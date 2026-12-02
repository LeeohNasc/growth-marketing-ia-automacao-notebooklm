# Runbook de implantação por gates — CriaFlow RC1

**Nada aqui foi executado.** Cada gate exige autorização própria; autorizar um gate não autoriza o seguinte.
Diagnóstico somente leitura para antes/depois de cada passo de banco: `scripts/rc/diagnostico-producao.sql`.

## Gate A — Código
1. Revisão final dos PRs (ordem): **#17 → #10 → #11 → #12 → #13 → #18 → #14 → #15 → #16**.
   - #12 e #18 tocam `app/(auth)/actions.ts`; #10 e #12 tocam `e2e/public.spec.ts`; #14/#15/#16 são empilhados
     (após cada merge, trocar a base do seguinte para `main` e atualizar a branch). Conflitos já resolvidos na branch
     `claude/criaflow-integracao-rc` servem de referência (blocos só acrescentados).
   - Após #12 + #18: o reenvio de confirmação deve passar pelo limitador (bucket `resend`), como na integração.
2. CI verde em cada merge e na `main` final. Regenerar bundles se o domínio mudar (`node apps/worker/scripts/build-edge.mjs`,
   `build-zernio-connect.mjs`) e conferir que não há diferença.
3. Merge não implanta nada (Vercel sem integração Git; Edge Functions e migrations são manuais).

## Gate B — Banco (produção `mxeazufhstmdvpvhfjhw`)
Pré-condições: Gate A concluído; janela combinada; `diagnostico-producao.sql` salvo como "antes".
1. **Backup**: confirmar backup diário/PITR do plano no painel e registrar o horário; opcional `pg_dump --schema-only`.
2. **Histórico** (opcional, recomendado antes de usar o CLI): `node scripts/migration-history.mjs` com snapshot novo →
   se idêntico ao de 02/12, `supabase migration repair` conforme `docs/HISTORICO_MIGRATIONS.md`. **Nunca `db push`.**
3. Migrations, **uma por vez**, conferindo o diagnóstico entre elas (SQL Editor ou `apply_migration` individual):
   | Ordem | Migration | Depende de | Efeito visível | Rollback |
   |---|---|---|---|---|
   | 1 | 19 `meta_deletion_count_fix` | — | contagem do callback Meta | sem arquivo (correção de função) |
   | 2 | 20 `analytics_exclude_simulated` | — | analytics ignora simuladas | `20261202000020_down.sql` |
   | 3 | 21 `billing_catalog_quotas` | 5, 3, 2 | nenhum (limites atuais preservados; quotas sem valor) | `…21_down.sql` |
   | 4 | 22 `billing_stripe` | 21 | nenhum até configurar a Stripe | `…22_down.sql` |
   | 5 | 23 `billing_manage` | 22 | nenhum | `…23_down.sql` |
   | 6 | 24 `auth_rate_limits` | — | limite de tentativas passa a valer | `…24_down.sql` (app libera sozinho) |
4. Verificação: diagnóstico "depois" — contagens iguais, `subscriptions_por_plano` igual, `tabelas_public_sem_rls = -`,
   cron e heartbeat em dia; `select app.workspace_limits(id) from workspaces` igual ao "antes".
Simulação local (dados sintéticos, mesmo schema): `bash scripts/rc-migrations-sim.sh` — tempos de 34–122 ms por
migration, integridade idêntica antes/depois, rollback 24→20 e reaplicação sem diferença.

## Gate C — Worker
1. Deploy `worker-tick` v8 a partir do bundle da `main` (backup da v7 em `claude/reelsflow-rollback-worker-tick-v7`).
2. Healthcheck: heartbeat < 2 min; `tick key choice` = `secret_keys/ok`; 0 `tick failed` por 1 h; cron 100%.
3. Rollback: redeploy da v7 (procedimento no README da branch de backup).
4. Se a conexão Zernio (#13) for liberada: deploy da Edge Function `zernio-connect` (desligada por padrão).

## Gate D — Web
1. Deploy de **preview** via CLI (projeto sem Git). Variáveis novas só no preview primeiro (ver Gate E).
2. Testes no preview: login, cadastro, recuperação, reenvio, exportação, contas, biblioteca, calendário, plano e
   faturamento (com cobrança indisponível se a Stripe não estiver configurada), axe nas telas principais.
3. Promoção para produção; rollback = promover o deployment anterior (`dpl_C6dhxcUg9mVspynKb2FHDBDmftpS` hoje).

## Gate E — Integrações e segredos (cada item separado)
| Item | Onde | Observação |
|---|---|---|
| `AUTH_RATE_SECRET` (≥ 32 chars) | Vercel | ativa o limite por e-mail com HMAC |
| IP Address Forwarding | Supabase → Auth → Rate Limits | faz o Auth limitar pelo IP do visitante (`Sb-Forwarded-For` já enviado) |
| `SUPABASE_SERVICE_ROLE_KEY` | Vercel | necessária para cobrança (webhook/checkout) |
| `STRIPE_SECRET_KEY` (sk_test), `STRIPE_WEBHOOK_SECRET`, `STRIPE_PORTAL_CONFIGURATION`, `BILLING_RECONCILE_TOKEN` | Vercel | só modo de teste; remover `STRIPE_PRICE_*` antigas do preview |
| Preços de teste em `billing_prices` + ativar versões dos planos | banco | depende de aprovação comercial (Gate G) para valores reais |
| Agendador da reconciliação (`POST /api/billing/reconcile`) | Vercel Cron ou pg_cron | diário |
| `ZERNIO_SELF_CONNECT`, `APP_URL` | Edge Function + Vercel | após confirmação comercial da Zernio |

## Gate F — Homologação com fornecedores
- Stripe sandbox: cartões 4242 / recusado / 3DS / pendente; webhooks entregues pela Stripe; portal; test clocks.
- Zernio: conexão de uma conta de teste por rede; desconexão; expiração.
- Publicação real controlada (1 conta de teste, 1 post) — autorização específica.
- Recuperação: reiniciar worker no meio de um job; reenvio de webhook; reconciliação.

## Gate G — Lançamento comercial
Preços e limites aprovados; termos de uso, política de privacidade e de cancelamento/reembolso (revisão jurídica);
nota fiscal/impostos; suporte; monitoramento e alertas; liberação gradual.
