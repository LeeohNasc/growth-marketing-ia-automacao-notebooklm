# O que depende só de você (até 14/12)

Os passos detalhados por painel estão em `CHECKLIST_CONFIG_HOMOLOGACAO.md`. Nada aqui passa pelo chat: chaves e senhas vão direto nos painéis.

| # | Ação | Onde | Tempo | Destrava |
|---|---|---|---|---|
| 1 | Supabase Auth da **demo**: Site URL e Redirect URLs | Supabase `criaflow-demo` → Authentication → URL Configuration | 5 min | cadastro e recuperação de senha na homologação |
| 2 | Stripe **Sandbox** na demo: chave `sk_test_`/`rk_test_`, webhook `/api/billing/webhook` com 14 eventos, `SUPABASE_SERVICE_ROLE_KEY` **da demo** e `BILLING_RECONCILE_TOKEN` | Stripe (modo teste) + Vercel `criaflow-demo` → Environment Variables | 30 min | teste comercial real de checkout, webhook, portal e cancelamento |
| 3 | Me enviar os IDs `price_…` de teste (não são segredo) | chat | 1 min | eu cadastro em `billing_prices` da demo |
| 4 | SMTP (exige domínio verificado) | Supabase `criaflow-demo` → Authentication → Emails → SMTP | 20 min + DNS | e-mails de cadastro sem o limite do e-mail padrão |
| 5 | Conferir se a chave Stripe do **Preview** do projeto `reelsflow` é de teste; se for `sk_live_`, apagar | Stripe → Developers → API keys; Vercel `reelsflow` → Environment Variables | 5 min | elimina o último resto de configuração sensível no Preview |
| 6 | Decidir sobre os Previews antigos do `reelsflow` (11/21, 11/25, 12/04), ligados ao banco de produção e protegidos por SSO | Vercel `reelsflow` → Deployments | 5 min | apagar é irreversível; mantê-los deixa um acesso interno à produção |
| 7 | Backup da produção na sua máquina: `bash scripts/backup/run-production-backup.sh`, e me enviar só o `.evidencia.txt` | sua máquina | 20–40 min | pré-requisito da janela |
| 8 | (Opcional) Zernio de teste: chave separada, conta de teste sua, depois `ZERNIO_SELF_CONNECT=true` na demo | painel da Zernio + Supabase/Vercel da demo | 20 min | teste de conexão de conta, sem publicar em contas reais |
| 9 | **Autorizar a janela** de produção: migrations 19–35, worker e app (`IMPLANTACAO_14_DEZ.md`) | chat | — | lançamento |
| 10 | Decisão GO/NO-GO depois da fumaça | chat | — | — |
