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
2. **Controle de tráfego** (`supabase/migrations/20261230000053_egress_controls.sql`, **aplicada na homologação em 23/12/2026**; produção não):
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

4. **Migration 54** (`20261231000054_egress_grants.sql`, **só local; aplicação na homologação depende de autorização**):
   - **contorno fechado**: o navegador não assina mais vídeo/áudio direto no Storage. A leitura exige uma concessão de 15 min
     criada por `egress_reserve` (só depois de contar o tráfego e passar pelo anti-abuso/cota). Miniaturas, imagens e
     origens de Card Editorial continuam como antes. Autenticação e papéis não mudaram; o worker (service role) não é afetado;
   - **estimado × medido**: `egress_measurements` guarda bytes efetivamente transferidos (logs do provedor/proxy, gravados só
     pelo servidor). O limite usa a estimativa (1 download completo por URL). A tela de Plano mostra as duas separadas e
     diz "Medição real do provedor ainda não disponível" enquanto não houver dado medido;
   - **mensagem certa**: limite/capacidade/anti-abuso não aparecem mais como "Vídeo não encontrado" (Biblioteca, Studio Pro,
     Tela Dividida, Auto Clips, Card Editorial, transcrição);
   - pro v3 (rascunho): `egress_bytes_month` = 150 GiB;
   - reversão: `docs/rollback/m54_homologacao.sql` (testada).
   - **Ordem obrigatória de implantação:** publicar o app desta versão **antes** de aplicar a 54. O app publicado hoje
     (dpl_H8Ved…) já reserva antes de assinar na Biblioteca, mas o Card Editorial, a exportação de dados e a transcrição só
     pedem a concessão a partir desta versão.
5. **Validação do adaptador S3 contra servidor S3 real** (Storage local do Supabase via protocolo S3, mesmo papel do R2;
   `apps/worker/test/s3.integration.test.ts`, roda só com `S3_IT_*` definidos): upload/download íntegros; arquivo privado
   (sem assinatura → recusado; assinatura adulterada → recusada; assinatura vale só para aquele objeto); leitura por
   intervalo (206 + Content-Range); **upload retomável multipart** (partes por URL pré-assinada, interrupção, retomada via
   ListParts, conclusão byte a byte idêntica); abort sem objeto residual; listagem por prefixo de workspace sem mistura.
   **Worker com `STORAGE_DRIVER=s3`** processou um upload real (download pré-assinado, ffprobe, miniatura via PUT, status
   `ready`). Padrão continua `supabase`; nenhum serviço pago foi ativado.
   - Observação: o Storage do Supabase recusa chaves não-ASCII; o R2 aceita. As chaves do app são sempre
     `uuid/uuid/original.ext`, então não há impacto.

## 26/12/2026 — integração R2 preparada no app (não ligada)
- Pacote compartilhado `packages/s3` (`@reelsflow/s3`): assinatura SigV4 + operações S3 (`S3Objects`: put, HEAD/tamanho,
  lista, apagar, URL pré-assinada, multipart). O worker usa o mesmo pacote (`S3Storage extends S3Objects`). Sem dependência nova.
- App: `apps/web/lib/storage/object-store.ts`. `STORAGE_DRIVER` ausente/`supabase` = comportamento atual. `s3` só liga
  com `S3_ENDPOINT` (http/https), `S3_ACCESS_KEY_ID` e `S3_SECRET_ACCESS_KEY`; configuração incompleta continua no Supabase.
  Opcionais: `S3_BUCKET` (media), `S3_REGION` (auto), `S3_PATH_STYLE`.
- Leituras centralizadas (`signPaths`/miniaturas e `getPlaybackAction`) passam pelo driver. No S3 o servidor só
  pré-assina caminhos de workspaces do usuário (prefixo UUID + `workspace_members` sob RLS), recusa `..` e limita a 1 h;
  o vídeo continua depois de `egress_reserve`.
- Testes: unidade do driver (3, sem rede) e integração do pacote contra servidor S3 real local (5/5, inclui put/HEAD/
  leitura pré-assinada). Dockerfile do worker copia `packages/s3` (e `connectors`/`_shared`, que já faltavam).
- **Falta para ligar** (fase 2): uploads do navegador (TUS → multipart), uploads diretos do app (`split/library`,
  `editorial/*`, `import/*`, miniaturas), transcrição (`download`) e exportação de dados passarem pelo driver; leitura
  com fallback por objeto durante a cópia. Nenhum arquivo foi migrado; nenhum serviço contratado.

## 26/12/2026 (rodada 3) — integração R2 concluída no código (não ligada, nada migrado)
**Como liga (quando autorizado):** mig 56 aplicada → bucket R2 privado + CORS do domínio do app expondo `ETag` →
`NEXT_PUBLIC_STORAGE_DRIVER=s3` + `S3_*` + `SUPABASE_SERVICE_ROLE_KEY` no app e `STORAGE_DRIVER=s3` + `S3_*` no worker →
migrar workspace por workspace (`apps/worker/scripts/storage-migrate.ts`, simulação por padrão) → depois de validado,
`app.storage_settings.driver = 's3'` para workspaces novos.

| Parte | Como ficou |
|---|---|
| Estado por workspace (mig 56) | `supabase → migrating → s3`; reversão `s3/migrating → reverting → supabase`; transições só pelo service_role, auditadas; `s3` recusado com cópia não verificada |
| Upload multipart retomável | `/api/storage/upload` (mp_create/sign/list/complete/abort) + `lib/storage/client-upload.ts` no envio da Biblioteca: partes de 8 MiB, 3 em paralelo, repetição com espera, retomada pelo uploadId salvo (partes aceitas pelo provedor são puladas) |
| Vídeos e miniaturas | PUT direto com **tamanho e tipo assinados** (o provedor recusa outro tamanho — testado); miniaturas, origens de cards, Tela Dividida, arquivo final do Card Editorial e importação por link (motor de vídeos longos em multipart pelo servidor) |
| Autorização | `storage_put_target` espelha as políticas de INSERT do storage.objects (editor, caminho pré-registrado em envio, miniatura sem miniatura, card existente); leitura só de workspaces visíveis pela RLS; `..` recusado; URLs de até 1 h |
| Conclusão | o servidor relê as partes no provedor, confere com o tamanho de `begin_media_upload` e grava o recibo; `complete_media_upload` aceita objeto do Supabase **ou** recibo |
| Transcrição e processamento | transcrição lê pelo driver; worker com `RoutedStorage` (lê do destino atual e cai no outro nas transições; escreve no destino atual; apaga nos dois) |
| Exportação | exportação de dados pessoais assina pelo driver (com a concessão de tráfego de antes) |
| Arquivos existentes | continuam no Supabase; o app lê por estado do workspace; durante a migração, HEAD no S3 decide |
| Migração | cópia por workspace com sha256 (baixa da origem, envia, **baixa do destino e compara**), idempotente, nunca sobrescreve conflito, nunca apaga a origem; registro em `app.storage_migration_log` |
| Rollback | por workspace (reversão copia de volta o que só existe no S3) e da mig 56 inteira (`docs/rollback/m56_homologacao.sql`, recusa com workspace fora do Supabase) |

**Testes:** banco 9 (mig 56) + 2 (Pro V3); rotas 10 contra S3 real local (tamanho assinado recusado pelo provedor,
multipart de ponta a ponta, retomada após queda, leitura em migração); worker 5 (migração, leitura roteada,
corrupção na origem, conflito no destino, reversão); carga: 5.000 assinaturas em 164 ms; 12 envios multipart
simultâneos de 12 MiB a 71,6 MiB/s (p95 2,0 s); página da Biblioteca durante a migração p95 364 ms (HEAD por item —
some depois do estado `s3`). Servidor S3 = Storage local do Supabase via protocolo S3 (mesmo papel do R2; **não é o R2**).

**Pendências antes de ligar:** validar no R2 real (CORS, `ETag` exposto, assinatura de `content-length` no R2,
abortar multipart incompleto por regra de ciclo de vida); worker da Edge Function (`worker-tick`) precisa de novo
bundle para ler `S3_*`; a página da Biblioteca durante `migrating` fica ~0,3 s mais lenta.

## 26/12/2026 (rodada 4) — revisão de segurança, desempenho e escalabilidade
**Corrigido nesta rodada:** corrida na migração (cache de 15 s do worker e envios em andamento gravando na origem
depois da listagem) — a ferramenta agora espera 30 s, repete passadas e não troca o estado final com envio pendente.

| Pendência | Risco | Tratamento proposto | Bloqueia ligar o R2? |
|---|---|---|---|
| Limite de requisições da rota de envio é em memória, por instância | um usuário pode passar de 600/min distribuindo entre instâncias | contador no banco (como `auth_rate_check`) | não para piloto; sim para abrir a todos |
| HEAD por item na Biblioteca durante `migrating` | latência maior no R2 real (rede) | consultar `storage_migration_log`/recibos em vez de HEAD | não (estado transitório) |
| Navegador pode tentar envio S3 em workspace `supabase`? | não: o servidor responde `mode: supabase` e o cliente usa TUS | — | — |
| Objetos órfãos de multipart abortado | custo de armazenamento | regra de ciclo de vida no bucket (R2_VALIDACAO_REAL) | sim |
| Assinatura de `content-length` no R2 | se o R2 ignorar, tamanho só é conferido na conclusão (recibo compara com o registrado) | teste 2 da validação | sim, até medir |
| Origem no Supabase nunca é apagada | custo duplicado de armazenamento durante a transição | exclusão exige autorização separada e período de observação | não |
| Advisors pré-existentes (proteção de senha vazada desligada; funções `security definer` executáveis) | já conhecidos, sem relação com a 56 | proteção de senha: mudança de configuração remota, pedir autorização | não |
| Índices e FKs sem índice (advisor de desempenho) | baixo no volume atual | revisar quando houver carga real | não |

## Limitações conhecidas
- **Fase 1 (Supabase):** até a 54 ser aplicada, o navegador do membro ainda pode assinar vídeos direto no Storage. Com a 54,
  só com concessão. A estimativa conta um download completo por URL: superestima prévias parciais e **subestima** downloads
  repetidos do mesmo vídeo pelo mesmo usuário na mesma hora (contados uma vez; a URL vale 10 min e a concessão 15 min).
  Só a medição do provedor (`egress_measurements`) mostra o tráfego real.
- **Fase 2 (R2):** toda assinatura passa pelo servidor, e o controle fica obrigatório.
- O upload retomável via TUS é do Supabase. Com o R2, o upload passa a S3 multipart pré-assinado (servidor já pronto e
  validado: `createMultipart`/`presignPart`/`listParts`/`completeMultipart`/`abortMultipart`). Falta o lado do navegador:
  trocar o `tus-js-client` por um uploader multipart e expor as rotas do app que chamam esses métodos após `begin_media_upload`.
- O app (Next) ainda assina leituras pelo Storage do Supabase. No R2, a assinatura passa a ser do servidor com `S3Signer`,
  sempre depois de `egress_reserve` — o mesmo ponto já centralizado em `getPlaybackAction`/`reserveEgress`.

## Plano de migração (quando autorizado)
1. Criar o bucket R2 privado e as chaves de API com escopo do bucket. Guardar os segredos só no cofre de ambiente
   (Vercel/worker), nunca no repositório.
2. Ligar `storage_driver = 's3'` primeiro **só para novos uploads**. A leitura tenta o R2 e cai no Supabase pelo prefixo
   do objeto.
3. Copiar os arquivos antigos com rclone (S3→S3). A cópia só lê do Supabase, o que gera egress uma vez (~volume total), e
   confere o sha256 já gravado em `media_assets`.
4. Depois de 30 dias sem leituras no Supabase, remover os originais. A exclusão precisa de **autorização separada**.
5. Reversão: voltar `storage_driver` para `supabase`. Os objetos antigos continuam no lugar até o passo 4.
