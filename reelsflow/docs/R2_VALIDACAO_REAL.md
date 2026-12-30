# Validação futura com o Cloudflare R2 real (preparada, NÃO executada)

Pré-requisito: autorização para contratar o R2 (há custo: armazenamento e operações; egress do R2 é gratuito).
Nada aqui foi executado: não há conta, bucket nem chave R2. Produção fica fora de todas as etapas.

## 1. Montagem (dono da conta, no painel da Cloudflare)
1. Bucket **privado** `zellon-hmlg-media` (homologação). Nunca reutilizar para produção.
2. Token de API R2 com **Object Read & Write restrito a esse bucket** (nada de conta inteira).
3. CORS do bucket: origem `https://criaflow-demo.vercel.app`; métodos `PUT, GET, HEAD`; cabeçalhos
   `content-type, content-length`; **`ExposeHeaders: ["ETag"]`** (sem ETag o envio multipart do navegador não conclui).
4. Regra de ciclo de vida: abortar envios multipart incompletos após 2 dias.
5. Segredos (nunca no chat, no repositório ou em logs): Vercel da homologação → `S3_ENDPOINT`
   (`https://<conta>.r2.cloudflarestorage.com`), `S3_BUCKET`, `S3_REGION=auto`, `S3_ACCESS_KEY_ID`,
   `S3_SECRET_ACCESS_KEY` e `SUPABASE_SERVICE_ROLE_KEY`; Edge Function `worker-tick` → os mesmos `S3_*`.
   **Ainda sem** `NEXT_PUBLIC_STORAGE_DRIVER`/`STORAGE_DRIVER` (o app segue no Supabase).

## 1.1 Configuração exata (copiar no painel; nenhum valor secreto aqui)
**Bucket** — nome `zellon-hmlg-media`, localização automática, acesso público **desligado**, sem domínio público
(`r2.dev` desligado). Classe de armazenamento: Standard.

**CORS** (Bucket → Settings → CORS policy):
```json
[
  {
    "AllowedOrigins": ["https://criaflow-demo.vercel.app"],
    "AllowedMethods": ["PUT", "GET", "HEAD"],
    "AllowedHeaders": ["content-type", "content-length"],
    "ExposeHeaders": ["ETag"],
    "MaxAgeSeconds": 3600
  }
]
```
Sem `*` em origem ou cabeçalhos. `DELETE` e `POST` não são necessários no navegador (criar/concluir/abortar
multipart e apagar são feitos pelo servidor com a chave).

**Credencial** (R2 → Manage API tokens → Create API token):
| Campo | Valor |
|---|---|
| Permissão | Object Read & Write |
| Escopo | **somente** o bucket `zellon-hmlg-media` |
| Validade (TTL) | 90 dias (renovar antes; anotar data) |
| Filtro de IP | nenhum (Vercel e Edge Functions não têm IP fixo) |
Guardar Access Key ID e Secret só nos segredos do Vercel (homologação) e da Edge Function `worker-tick`.
Nunca reutilizar o token de outro bucket nem um token de conta inteira.

**Limpeza automática** (Bucket → Settings → Object lifecycle rules):
| Regra | Prefixo | Ação |
|---|---|---|
| `abort-multipart-2d` | (todos) | abortar envios multipart incompletos após **2 dias** |
Não criar regra de expiração de objetos: arquivos da Biblioteca são apagados pelo worker (`purge`, 30 dias após
excluir), nunca pelo bucket — uma expiração automática apagaria mídia válida.

**Variáveis** (nomes; valores só no painel):
| Onde | Variáveis |
|---|---|
| Vercel `criaflow-demo` | `S3_ENDPOINT`, `S3_BUCKET`, `S3_REGION=auto`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `SUPABASE_SERVICE_ROLE_KEY`; depois, para ligar: `NEXT_PUBLIC_STORAGE_DRIVER=s3` |
| Edge Function `worker-tick` | `S3_ENDPOINT`, `S3_BUCKET`, `S3_REGION`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`; para ligar: `STORAGE_DRIVER=s3` |
| Banco | mig 56 (aplicada) e mig 57 (limite global de envio — aplicar antes de ligar) |

**Checklist de aceite** (todos obrigatórios antes do piloto):
- [ ] bucket privado (GET sem assinatura → 403)
- [ ] CORS com `ETag` exposto (preflight do navegador responde 200 e `Access-Control-Expose-Headers: ETag`)
- [ ] token restrito ao bucket (acesso a outro bucket → 403)
- [ ] regra de abortar multipart ativa
- [ ] testes 1–6 abaixo aprovados
- [ ] mig 57 aplicada (limite global ativo; sem ela a rota usa o contador por instância)
- [ ] custo estimado registrado (armazenamento + operações classe A/B) e aprovado

## 2. Testes contra o R2 (sem ligar nada no app)
| # | Teste | Como | Aprovação |
|---|---|---|---|
| 1 | Protocolo | `S3_IT_*` = credenciais do R2 → `pnpm --filter @reelsflow/worker exec vitest run test/s3.integration.test.ts` | 5/5 |
| 2 | Tamanho assinado | `supabase/tests/route/object-store.int.ts` com `S3_IT_*` do R2 | o R2 recusa PUT de tamanho diferente (se aceitar: **bloqueante**; trocar por POST com política) |
| 3 | Multipart + retomada | mesmo arquivo (testes "S3 real") | 10/10 |
| 4 | Carga | `route/storage-load.int.ts` | sem erro; p95 da Biblioteca em migração < 1,5 s |
| 5 | Migração e reversão | `test/storage-migrate.test.ts` com `S3_IT_*` do R2 | 6/6 |
| 6 | CORS no navegador | envio real de 60 MB pela Biblioteca num workspace de teste com o driver ligado (etapa 3) | conclui, retoma após recarregar |

## 3. Piloto na homologação (cada passo exige autorização própria)
1. Ligar `NEXT_PUBLIC_STORAGE_DRIVER=s3` (app) e `STORAGE_DRIVER=s3` (worker). `app.storage_settings.driver` continua
   `supabase`: só workspaces migrados usam o R2.
2. Migrar **um** workspace de teste vazio (`cliente-teste-02-498880`): simulação → `--apply`.
3. Regressão completa (Biblioteca, Studio Pro, Auto Clips, Tela Dividida, exportação, Landing V5) nesse workspace.
4. Migrar um workspace com mídia (`estudio-aurora`, 78 arquivos) — custo único de egress do Supabase ≈ volume dele.
5. Medir 30 dias de `egress_measurements` → portões `r2_validated` e `margin_validated` → só então o roteiro de 150 GB.

## 4. Reversão em qualquer ponto
- Workspace: `storage-migrate.ts --mode revert --apply` (copia de volta o que só existe no R2, confere sha256).
- App/worker: remover `NEXT_PUBLIC_STORAGE_DRIVER`/`STORAGE_DRIVER` (só depois de todos os workspaces em `supabase`).
- Banco: `docs/rollback/m56_homologacao.sql` (recusa se houver workspace fora do Supabase).
- Worker: reimplantar `docs/rollback/worker-tick-homolog-v8/index.ts`.
