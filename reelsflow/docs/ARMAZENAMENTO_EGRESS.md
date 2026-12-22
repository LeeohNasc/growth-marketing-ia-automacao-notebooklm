# Armazenamento e tráfego de saída (egress) — comparação e plano

Data: 22/12/2026. Preços oficiais e cenários de custo estão em [`COST_MODEL.md`](COST_MODEL.md) (revisão da noite).
**Nada foi contratado e nenhum arquivo real foi migrado.**

## O problema
Os vídeos ficam no Supabase Storage (bucket privado `media`). Cada visualização, download, exportação e publicação
(a Meta/Zernio baixa o vídeo por URL assinada) gera egress. No Supabase Pro isso custa US$ 0,09/GB acima de 250 GB/mês.
Um cliente no teto (100 GB/mês) custa ~US$ 8,78 só de egress, e esse valor domina o custo.

## Comparação
| Critério | Supabase Storage | Cloudflare R2 | Backblaze B2 | bunny.net |
|---|---|---|---|---|
| Armazenamento | US$ 0,0213/GB (100 GB no Pro) | US$ 0,015/GB | US$ 0,00695/GB | US$ 0,01/GB (1 região) |
| Egress | US$ 0,09/GB acima de 250 GB | **grátis** | grátis até 3× o volume armazenado, depois US$ 0,01/GB | CDN US$ 0,045/GB na América do Sul (valor conflitante) |
| Operações | incluídas | A US$ 4,50/mi, B US$ 0,36/mi (desprezível no nosso volume) | classes A/B/C grátis | incluídas |
| Arquivos privados | RLS + URL assinada | URL pré-assinada SigV4 (bucket privado) | URL pré-assinada S3 | token de URL |
| Upload retomável | **TUS** (usado hoje, `tus-js-client`) | S3 multipart (sem TUS) | S3 multipart | API própria |
| Worker/Zernio | `signedUrl` (hoje) | `signedUrl` → presign (adaptador pronto) | idem (S3) | outra API |
| Distribuição de vídeo | CDN Supabase (egress cacheado US$ 0,03) | Cloudflare (domínio próprio + cache) | CDN parceira (Cloudflare com Bandwidth Alliance) | CDN nativa |
| Migração | — | cópia S3→S3 (rclone), sem custo de saída do R2 | idem | idem |
| Ponto de atenção | custo do egress | upload retomável muda (multipart) | a regra de 3× exige monitoramento | API não-S3, egress pago |

**Recomendação técnica:** usar **Cloudflare R2** para os vídeos (`media`), com o banco/Auth no Supabase. R2 é a única opção
com egress grátis sem condição, tem API S3 padrão e se integra a workers. B2 custa menos para armazenar, mas o egress
grátis vale até 3× o armazenado: serve como alternativa ou backup frio. bunny.net não resolve o problema, porque cobra egress.
**A contratação depende da sua autorização.** O R2 tem cota grátis de 10 GB, mas pede conta Cloudflare com meio de pagamento.

## O que foi implementado (sem ligar nada em produção)
1. **Adaptador S3** (`apps/worker/src/s3.ts`): `S3Storage` implementa a mesma interface `StorageAdapter` do worker
   (download/upload/remove/list/exists/signedUrl). A assinatura AWS SigV4 é própria, sem dependência nova, e foi validada com os
   **vetores oficiais da AWS** (URL pré-assinada e cabeçalho Authorization) em `apps/worker/test/s3.test.ts`. Funciona com
   R2, B2, AWS S3 e Supabase Storage via protocolo S3. O padrão continua `SupabaseStorage`.
2. **Controle de tráfego** (`supabase/migrations/20261230000053_egress_controls.sql`, **só local; não aplicada**):
   - métrica `egress_bytes_month` no livro-razão de cotas, com o tamanho lido do banco (o cliente não informa);
   - **reserva atômica e idempotente**: usa `quota_reserve`/`quota_commit`, que já existem (advisory lock), e a mesma URL
     para o mesmo usuário, vídeo, finalidade e hora conta uma vez;
   - **limite por assinatura**: chave `egress_bytes_month` no plano ou em `subscriptions.limits`. Só bloqueia com
     `enforce_plan_quotas` ligado. **Nenhum valor comercial foi definido**;
   - **teto da infraestrutura**: `app.infra_settings.egress_month_bytes_global` (nulo = desligado);
   - **anti-abuso**: até 120 URLs por usuário por minuto (configurável) e erro 54000 acima disso. Fica sempre ligado;
   - a publicação pelo worker é **registrada, nunca bloqueada** (`apps/worker/src/egress.ts`);
   - a prévia da biblioteca passa pelo controle (`getPlaybackUrlAction`). Se o banco não tiver a migration 53, a prévia
     continua funcionando;
   - a tela de consumo mostra "Tráfego de vídeos no mês (estimado)", e `billing_catalog` passa a filtrar preços por mercado.
3. **Testes**: 7 testes de banco (`egress.test.ts`): monitoramento sem bloqueio, limite por assinatura, isolamento entre
   clientes, anti-abuso, teto global, chave do servidor, catálogo por mercado e plano com 1 conta por rede. Mais 4 testes do
   adaptador S3.

## Limitações conhecidas
- **Fase 1 (Supabase):** o navegador do membro ainda pode assinar URLs direto no Storage (política RLS atual). O controle cobre
  as URLs emitidas pelo servidor e pelo worker. A estimativa conta um download completo por URL, o que superestima a prévia
  parcial e é conservador.
- **Fase 2 (R2):** toda assinatura passa pelo servidor, e o controle fica obrigatório.
- O upload retomável via TUS é do Supabase. Com o R2, o upload passa a S3 multipart pré-assinado, que exige trocar o
  `tus-js-client` por um uploader multipart (partes de 5–50 MB, retomável por parte).

## Plano de migração (quando autorizado)
1. Criar o bucket R2 privado e as chaves de API com escopo do bucket. Guardar os segredos só no cofre de ambiente
   (Vercel/worker), nunca no repositório.
2. Ligar `storage_driver = 's3'` primeiro **só para novos uploads**. A leitura tenta o R2 e cai no Supabase pelo prefixo
   do objeto.
3. Copiar os arquivos antigos com rclone (S3→S3). A cópia só lê do Supabase, o que gera egress uma vez (~volume total), e
   confere o sha256 já gravado em `media_assets`.
4. Depois de 30 dias sem leituras no Supabase, remover os originais. A exclusão precisa de **autorização separada**.
5. Reversão: voltar `storage_driver` para `supabase`. Os objetos antigos continuam no lugar até o passo 4.
