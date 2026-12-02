# Registro de exclusão — 6 prévias ligadas à produção (Etapa 3)

Autorização: usuário, 01/12/2026. Execução: 2026-12-01T23:01:26+00:00 → 2026-12-01T23:02:43+00:00 (UTC). Sem valores de credenciais neste registro.

## Motivo
Prévias de 23–24/11 com a chave de serviço **legada** do Supabase de produção e segredos do Stripe da prévia
embutidos no deploy (comprovado em 01/12, 11:53–11:55 UTC, pelos logs do gateway de produção). A exclusão remove as cópias
acessíveis; a revogação efetiva da chave é a desativação das chaves legadas (etapa separada, não executada).

## Excluídas (uma por vez)

| # | Deploy | Endereço | Criado (UTC) | Região | Segredos embutidos (nomes) | Pré-verificação | DELETE | Pós: deploy | Pós: produção |
|---|---|---|---|---|---|---|---|---|---|
| 1 | `dpl_Ly71WWfLFcj97mTjm2VL2BQbpeYi` | reelsflow-9xfmaexw8-leeohnasc.vercel.app | 2026-11-23T02:33+00:00 | iad1 | STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET, SUPABASE_SERVICE_ROLE_KEY | preview, 0 alias, não é produção/rollback, domínio → `dpl_C6dhxcUg…`, site 200 | 200 (23:01:41) | GET 404 (removido) | domínio → `dpl_C6dhxcUg…`, `/` 200, `/login` 200, produção READY, rollback READY |
| 2 | `dpl_Dr4ztCodUXapsNQVgbBCoyfZ8iEH` | reelsflow-nxz71dbc1-leeohnasc.vercel.app | 2026-11-23T05:23+00:00 | iad1 | STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET, SUPABASE_SERVICE_ROLE_KEY | preview, 0 alias, não é produção/rollback, domínio → `dpl_C6dhxcUg…`, site 200 | 200 (23:01:56) | GET 404 (removido) | domínio → `dpl_C6dhxcUg…`, `/` 200, `/login` 200, produção READY, rollback READY |
| 3 | `dpl_5fugtaakm8zuiBYV7zf4suqR9Uyh` | reelsflow-6dbzjdsv4-leeohnasc.vercel.app | 2026-11-23T05:23+00:00 | gru1 | STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET, SUPABASE_SERVICE_ROLE_KEY | preview, 0 alias, não é produção/rollback, domínio → `dpl_C6dhxcUg…`, site 200 | 200 (23:02:11) | GET 404 (removido) | domínio → `dpl_C6dhxcUg…`, `/` 200, `/login` 200, produção READY, rollback READY |
| 4 | `dpl_59qAj2xVfq76HkufGLf89stSKJde` | reelsflow-oa2ss33yr-leeohnasc.vercel.app | 2026-11-23T23:28+00:00 | iad1 | STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET, SUPABASE_SERVICE_ROLE_KEY | preview, 0 alias, não é produção/rollback, domínio → `dpl_C6dhxcUg…`, site 200 | 200 (23:02:22) | GET 404 (removido) | domínio → `dpl_C6dhxcUg…`, `/` 200, `/login` 200, produção READY, rollback READY |
| 5 | `dpl_3Gt1Fn4Qdtj52C42yQGcQCqUENtT` | reelsflow-npowcekzu-leeohnasc.vercel.app | 2026-11-24T04:59+00:00 | gru1 | STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET, SUPABASE_SERVICE_ROLE_KEY | preview, 0 alias, não é produção/rollback, domínio → `dpl_C6dhxcUg…`, site 200 | 200 (23:02:30) | GET 404 (removido) | domínio → `dpl_C6dhxcUg…`, `/` 200, `/login` 200, produção READY, rollback READY |
| 6 | `dpl_FJonTcvBEpRhbeubZzcVWDQH1NpK` | reelsflow-9cw7yulix-leeohnasc.vercel.app | 2026-11-24T10:42+00:00 | gru1 | STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET, SUPABASE_SERVICE_ROLE_KEY | preview, 0 alias, não é produção/rollback, domínio → `dpl_C6dhxcUg…`, site 200 | 200 (23:02:38) | GET 404 (removido) | domínio → `dpl_C6dhxcUg…`, `/` 200, `/login` 200, produção READY, rollback READY |

Interrupções: nenhuma.

## Preservados
- Produção: `dpl_C6dhxcUg9mVspynKb2FHDBDmftpS` (domínio `reelsflow-xi.vercel.app`), READY.
- Rollback do app: `dpl_4mNPp6iTHdztefTVQbBogRNad5kN`, READY.
- As outras 5 prévias de 21/11 (não apontam para a produção; aguardam autorização própria): `dpl_DGsZaDKBXWc5ygA2PwckZwRD81sd`,
  `dpl_5TBras1YJdZupJZWzmi5zZDHajKT`, `dpl_G6CJ7qzoVpNpUaH689ZkyA8rSNrf`, `dpl_9SC6ivYxcbMbsHP8xC2Qr8GZT3h6`,
  `dpl_8BFBfbU4fqYS26efPLZjPv5shJkU` (alias `reelsflow-homolog.vercel.app`).

## Estado após a exclusão (23:03 UTC)
10 prévias e 11 deploys de produção restantes no projeto; site `/` e `/login` 200; worker com sinal às 23:03,
agendador 18/18 em 15 min, 0 alertas; dados inalterados. Chaves Supabase, Stripe, Zernio, banco e Edge Functions não alterados.

## Pendências
- Desativar as chaves legadas do Supabase (revogação efetiva) — após o relatório de 24 h e autorização.
- Excluir as outras 5 prévias e decidir o alias `reelsflow-homolog`; regenerar o token de bypass da Vercel; confirmar chaves de teste do Stripe.
