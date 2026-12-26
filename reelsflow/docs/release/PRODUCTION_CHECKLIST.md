> **Desatualizado (26/12/2026):** a lista vigente está em `CHECKLIST_DEFINITIVO_BR.md`.

# Checklist de produção: implantação de 14/12/2026

**Só pode ser executada com a sua autorização expressa.** Nada desta lista foi executado em produção.
Ordem das migrations 19–39, critérios GO/NO-GO e auditoria final: `F9_1_FECHAMENTO.md`. Rollback: `ROLLBACK_PLAN.md`. Backup: `BACKUP_RESTORE.md`. O que depende de você: `ACOES_DO_RESPONSAVEL.md`.

## 0. Estado da produção (somente leitura, 12/12/2026 às 19h UTC)

| Item | Produção hoje | Necessário para lançar |
|---|---|---|
| Supabase `mxeazufhstmdvpvhfjhw` | 13 migrations (1–11, 15, 17); 19 MB de banco; 172 MB em Storage; 3 usuários | migrations 19–42 (24 pendentes; contagem da produção lida em 12/12, não relida em 14/12) |
| Plano do Supabase | **Free** (organização inteira) | decisão sua (ver §1, item 0) |
| Edge Functions | `worker-tick` v7, `delete-account` v3, `meta-data-deletion` v2 | as mesmas, mais **`zernio-connect`**, que hoje não existe em nenhum ambiente |
| Vercel `reelsflow` (Production) | só 3 variáveis públicas: `NEXT_PUBLIC_SITE_URL`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | as variáveis do §2 |
| Deploy de produção | `dpl_C6dhx…`, de 01/12 (antes do billing e do redesign) | build do commit final |
| Stripe | conta BR com `charges_enabled=false` e `payouts_enabled=false` | conta ativada, mais preços em Live Mode |

## 1. Pré-requisitos (D-1 e D-0)

| # | Passo | Quem | Como verificar |
|---|---|---|---|
| 0 | **Plano do Supabase da produção.** No Free, o projeto **pausa após 7 dias sem atividade** e o desempenho é limitado: a homologação Free saturou em cerca de 94 requisições/s (`TEST_RESULTS.md` §5). Se houver backup diário automático no painel, confirmar ao vivo; eu não verifiquei. Recomendo o plano Pro antes de receber clientes pagantes. | você (gera custo) | painel *Billing* da organização |
| 1 | Backup lógico da produção: `bash scripts/backup/run-production-backup.sh`, na sua máquina | você | `.evidencia.txt` diz "restauração isolada COMPROVADA (banco + arquivos)" |
| 2 | Leitura da produção: publicações nos próximos 60 min e resíduos de B1 | eu, só leitura | lista vazia, ou fila pausada durante a janela |
| 3 | `DB_URL=… EXPECT_REF=mxeazufhstmdvpvhfjhw bash scripts/release/apply-pending.sh --dry-run` | você, ou eu com autorização | lista exatamente as 22 pendentes |
| 4 | Variáveis do §2 cadastradas na Vercel (Production) e secrets do §3 no Supabase | você | eu confiro só os **nomes** pela API |
| 5 | Stripe: conta ativada (`charges_enabled=true`), produtos com o nome **Zellon AI**, preços Live aprovados, endpoint de webhook Live | você | eu leio pela API, sem alterar |
| 6 | Supabase Auth da produção: SMTP próprio, Site URL `https://<domínio>`, Redirect URLs | você | e-mail de recuperação chega na sua caixa |
| 7 | Textos jurídicos sem marcadores "[A definir]" (termos, privacidade e contato) | você ou assessoria | `grep -n "\[A definir\|\[Lista\|\[Prazos\|\[E-mail" apps/web/app/{terms,privacy}/page.tsx` sem resultado |

## 2. Variáveis da Vercel `reelsflow` (Production): nomes, sem valores

| Variável | Para quê | Obrigatória |
|---|---|---|
| `SUPABASE_SERVICE_ROLE_KEY` (da **produção**) | webhook e conciliação de cobrança, ações de servidor | sim |
| `AUTH_RATE_SECRET` (≥ 32 caracteres aleatórios) | limite de tentativas de login e recuperação com HMAC | sim |
| `STRIPE_SECRET_KEY` (`sk_live_…`) e `BILLING_ALLOW_LIVE=true` | checkout real; sem a segunda, o app recusa chave live | sim, para vender |
| `STRIPE_WEBHOOK_SECRET` (do endpoint Live `https://<domínio>/api/billing/webhook`, 14 eventos) | validar webhooks | sim, para vender |
| `STRIPE_PORTAL_CONFIGURATION` (`bpc_…` Live) | portal do cliente | recomendada |
| `BILLING_RECONCILE_TOKEN` (≥ 32 caracteres) e um agendador que chame `POST /api/billing/reconcile` | conciliação diária | sim |
| `ZERNIO_SELF_CONNECT=true` | mostrar "Conectar conta" via Zernio | se a Zernio for a integração de lançamento |
| `TOKEN_ENCRYPTION_KEY`, `INSTAGRAM_APP_ID`/`INSTAGRAM_APP_SECRET`, `META_*` | login nativo do Instagram (alternativa à Zernio) | só se usar o conector nativo |
| `GROQ_API_KEY` (Sensitive; chave **própria da produção**, nunca a da homologação) | IA e Zellon Assistant (sem ela, IA fica desligada com aviso; navegação continua) | só se a IA for lançada |

**IA — antes de ligar em produção** (migrations 36–39; a conta Groq gratuita informa 100 pedidos/dia por modelo e a documentação cita 10/min, ver `F9_1_FECHAMENTO.md` §2): ajustar `public.ai_settings` à capacidade REAL da conta Groq de produção (`global_tokens_per_minute` ≈ 75% do TPM, `global_tokens_per_day` ≈ 90% do TPD, `global_daily_requests`, cotas por usuário/workspace e `global_daily_budget_micros`). Os padrões da migration 38 (6.000/min, 180.000/dia) supõem o plano gratuito; com plano pago, subir. Conferir depois da 1ª chamada: `select rl_limit_tokens, rl_limit_requests from ai_requests order by created_at desc limit 1` (limites que a própria Groq informa).

## 3. Secrets das Edge Functions no Supabase da produção (*Edge Functions → Secrets*)

| Secret | Função |
|---|---|
| `ZERNIO_API_KEY` (chave **de produção** da Zernio, separada da de teste) | `zernio-connect` e `worker-tick` |
| `APP_URL=https://<domínio>` | `zernio-connect` (retorno do OAuth) |
| `ZERNIO_SELF_CONNECT=true` | `zernio-connect` |

## 4. Janela (cerca de 25 min, em horário de pouco uso)

1. **Migrations:** `DB_URL=… EXPECT_REF=mxeazufhstmdvpvhfjhw bash scripts/release/apply-pending.sh`
   - Aplica uma migration por transação, com `lock_timeout` de 10 s, e para no primeiro erro.
   - **Nunca usar `supabase db push`.**
2. **Edge Functions**, todas do commit final:
   - `worker-tick` (index e bundle). Conferir `tick done` sem erro por 5 min.
   - **`zernio-connect`** (nova; `verify_jwt` ligado).
   - `delete-account` e `meta-data-deletion`: a diferença para a produção é só o comentário de marca. Reimplantar é opcional.
3. **App:** deploy de produção do projeto `reelsflow` com o commit final. Depois do merge, só com a sua autorização.
4. **Agendador da conciliação de cobrança**, por exemplo pg_cron + pg_net, ou cron da Vercel, chamando `POST /api/billing/reconcile` com o token.
5. **Fumaça (15 min), sem cobrança e sem publicação real:**
   - login, logout e recuperação de senha (e-mail chega);
   - cadastro de um usuário de teste → onboarding → Starter;
   - Biblioteca, Composer e Fila;
   - Assinatura: a página mostra os preços Live corretos. **Não pagar.** Uma compra real só com aprovação específica (`STRIPE_VALIDATION.md` §7);
   - `POST /api/billing/webhook` sem assinatura → 400;
   - cabeçalho `content-security-policy` presente; cookie com `Secure`;
   - `worker_last_seen` com menos de 2 min.
6. **Monitoramento nas 2 h seguintes:** logs da Vercel (5xx), `ops_alerts`, `worker_heartbeats` e eventos da Stripe com falha.

## 5. Critérios de rollback

Ver `ROLLBACK_PLAN.md`. Resumo:

| Sinal | Ação |
|---|---|
| Migration com erro | Parar e avaliar; descer na ordem reversa |
| Worker com erro repetido | Voltar para a v7 |
| App 5xx | Promote do deploy anterior na Vercel |
| Cobrança | Desativar o endpoint Live na Stripe |
