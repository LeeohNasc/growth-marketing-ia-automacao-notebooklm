# Zellon AI 5.2 — Apify Integration RC1 — **DESCONTINUADA no 5.2 RC2**

> **Atualização (RC2):** o responsável decidiu descartar o download automático do YouTube.
> - O código foi arquivado em `archive/apify-5.2/` (fora do build).
> - A interface foi removida: o Auto Clips voltou à versão anterior.
> - As rotas `/api/media/provider` e `/api/integrations/apify/webhook` respondem 410, sem rede.
> - O teste `apify-discontinued.int.ts` impede o retorno de referências à Apify.
> - Migration 50 e dados foram mantidos; o orçamento é 0. Nenhuma variável `APIFY_*` está configurada.
>
> O conteúdo abaixo é o registro histórico do RC1.

Estado: **implantado em homologação, DESLIGADO**. O caminho YouTube → Apify está bloqueado no código porque a autorização para baixar vídeos do YouTube **não foi comprovada**.

## 1. Fontes consultadas (documentação oficial)

| Item | Fonte | Uso |
|---|---|---|
| Executar Actor | `POST /v2/actors/{actorId}/runs` (docs.apify.com/api/v2/act-runs-post) | `timeout`, `memory`, `maxTotalChargeUsd`, `webhooks` (JSON em Base64), corpo = input |
| Consultar execução | `GET /v2/actor-runs/{runId}` | `status`, `defaultDatasetId`, `usageTotalUsd` |
| Abortar | `POST /v2/actor-runs/{runId}/abort` | cancelamento e prazo estourado |
| Resultado | `GET /v2/datasets/{id}/items?clean=true&format=json` | item do vídeo |
| Autenticação | `Authorization: Bearer <token>` (recomendado pela Apify) | o token nunca vai na URL |
| Webhooks ad hoc | docs.apify.com/platform/integrations/webhooks | `headersTemplate` com segredo; pode haver reentrega → handler idempotente |
| Actor | `streamers/youtube-video-downloader` (id `UUhJDfKJT2SsXdclR`, publicado pela Apify) | input `videos[{url}]`, `storeInKVStore`, `preferredQuality`, `preferredFormat`; saída `id`, `downloadedFileUrl` |

## 2. Conformidade

- **Fato:** os Termos do YouTube proíbem baixar conteúdo, exceto pelos recursos que o próprio YouTube oferece.
- **Fato:** não encontrei licença ou autorização do YouTube para esse Actor.
- **Decisão:** no registro (`apps/web/lib/providers/registry.ts`) o Actor está como `authorization: "unverified"`, e `availability()` devolve `not_authorized`.
- **Como mudar:** só por alteração de código revisada, com evidência anexada. Não há variável de ambiente que libere esse caminho em produção. `APIFY_TEST_APPROVE` só funciona com `NODE_ENV=test`.
- **Alternativa ativa:** o arquivo original, baixado pelo YouTube Studio → Baixar. O arquivo vai para a Biblioteca ou entra por link do Drive/Dropbox (Long Video Engine).

## 3. Arquitetura

```
Auto Clips (modo YouTube)
  └─ POST /api/media/provider {status|start|poll|cancel}   (sessão + mesma origem + papel editor)
       ├─ provider_import_begin   → teto por execução = min(APIFY_MAX_COST_USD, saldo do workspace, saldo global)
       ├─ Apify POST /runs (maxTotalChargeUsd, webhook com segredo)
       ├─ webhook /api/integrations/apify/webhook → relê a execução NA APIFY (corpo não é confiável)
       ├─ provider_import_sync    → sucesso só se dataset.id == video_id pedido (senão wrong_video)
       ├─ begin_media_import + drive()  (Long Video Engine: SSRF, 50 MB/limite do plano, MP4 validado, em partes)
       └─ provider_import_finish  → mídia vem da importação ligada; Auto Clips seleciona só ela
```

Migration **50** (`supabase/migrations/20261227000050_provider_imports.sql`; rollback em `docs/rollback/20261227000050_down.sql`):

- Tabela `provider_imports` com RLS por workspace. A coluna `file_url` não pode ser lida pelo cliente.
- Escritas só com a chave do servidor (`AI_SERVER_KEY`).
- Orçamento:
  - `app.provider_workspace_budgets`: teto mensal por cliente, fora dos planos comerciais.
  - `app.provider_settings.global_monthly_usd`: teto global.
  - Os dois valem **0 por padrão**, ou seja, a integração falha fechada.
  - Uma execução em andamento reserva o teto inteiro até o custo real ser conhecido.
- Limites: 2 ativos e 10 por dia por workspace.
- Duplicidade: o mesmo vídeo em andamento reaproveita o pedido; um vídeo já concluído reaproveita a mídia, sem custo.
- Expiração: `starting` expira em 15 min; `running` e `importing` expiram em 3 h.
- Auditoria: `provider.import_started|succeeded|failed|wrong_video|cancelled|done`.

## 4. Variáveis (somente backend; nenhuma configurada na homologação)

| Variável | Obrigatória | Padrão |
|---|---|---|
| `APIFY_ENABLED` | sim (`true`) | desligado |
| `APIFY_API_TOKEN` | sim | — |
| `APIFY_ACTOR_ID` | sim (precisa estar no registro) | — |
| `APIFY_MAX_COST_USD` | sim (0 < x ≤ 100) | — |
| `APIFY_WEBHOOK_SECRET` | sim (≥ 32 caracteres) | — |
| `NEXT_PUBLIC_SITE_URL` (https) e `AI_SERVER_KEY` | já existentes | — |
| `APIFY_RUN_TIMEOUT_SECS` | não | 900 (60–3600) |
| `APIFY_FILE_HOSTS` | não | `api.apify.com` |
| `APIFY_REQUEST_TIMEOUT_MS` | não | 15000 |
| `APIFY_API_BASE` | não (testes) | `https://api.apify.com` |

## 5. Checklist de ativação (nada disto foi feito)

1. Comprovar a autorização, com evidência escrita: licença do provedor ou dos titulares, ou restringir a vídeos do próprio canal com prova de titularidade. Sem isso, **não ativar**.
2. Alterar `authorization` no registro, com revisão de código.
3. Confirmar com uma execução real controlada:
   - se `downloadedFileUrl` (KVS) é público ou exige token. O motor baixa **sem** credencial e nunca envia o token para fora da API da Apify;
   - os campos reais da saída do Actor.
4. Aprovar um orçamento:
   - `update app.provider_settings set global_monthly_usd = X`;
   - para cada cliente: `insert into app.provider_workspace_budgets`.
5. Configurar as variáveis no ambiente de destino (nunca copiar de produção) e criar o segredo do webhook.

## 6. Testes executados (resultados medidos)

| Suíte | Resultado |
|---|---|
| Banco: `provider-import.test.ts` (chave, papel, orçamento, idempotência, vídeo errado, isolamento, cancelamento, expiração) | 7/7 |
| Rotas com **API Apify simulada** (`provider-route.int.ts`): desligado por padrão, `not_authorized`, Actor fora do registro, 401/403/404/422, Bearer sem token na URL, teto de custo, webhook com segredo e corpo forjado ignorado, reentrega idempotente, vídeo errado, resultado ambíguo, host fora da lista, FAILED/TIMED-OUT com custo, 401/500/resposta inválida/timeout liberando orçamento, cancelamento com abort, prazo estourado, limite diário, sem orçamento → 402 sem chamar o provedor, resposta sem token nem link do arquivo | 8/8 |
| Suíte completa do banco + worker + rotas (`scripts/test-db.sh`) | 337 + 48 + 163 (5 ignorados), 0 falhas |
| Domínio | 388/388 |
| Typecheck, lint, build | ok |
| E2E local (Playwright) | 96 passou, 4 ignorados |
| Homologação autenticada (rc2 + 2 cenários 5.2) | 30/30 (`docs/evidencias/apify-5-2/regressao-homolog.json`) |

Não houve nenhuma chamada real à Apify: sem credencial, sem autorização e sem orçamento aprovado.

## 7. Homologação

- Migration 50 aplicada em `oejdfucnvrsusdbjkfmm`.
- Verificado:
  - teto global 0, nenhum orçamento por workspace;
  - RLS ativo;
  - `file_url` não pode ser lido pelo cliente;
  - anon executa só `provider_import_sync` (que exige a chave do servidor).
- Deploy `dpl_DpwpEsDqaGPrnqqFUvSVaU2jSKaM` promovido em `criaflow-demo.vercel.app`, sem variáveis `APIFY_*`:
  - o webhook responde 503;
  - a rota sem sessão responde 401;
  - o Auto Clips mostra "Importação automática indisponível" e mantém as instruções do arquivo original.

## 8. Limitações conhecidas

- A transferência para a Biblioteca só avança enquanto a página do usuário estiver consultando o status. Se a página for fechada, a transferência retoma na próxima visita ou expira em 3 h. Isso acontece porque o upload roda com a sessão do usuário.
- Não está verificado se o link do arquivo na KVS exige autenticação (item 3 do checklist).
- Custo estimado pelo preço do Store: US$ 0,006/MB no plano FREE, cerca de US$ 0,30 por 50 MB. **Preço do Store, a confirmar** na conta antes de aprovar orçamento.
- Produção, Stripe e planos comerciais não foram alterados.
