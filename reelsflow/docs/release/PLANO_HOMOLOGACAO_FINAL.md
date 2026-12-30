# Plano exato da validação final na homologação (comercial + acesso)

Estado em 27/12/2026: **não executado** — depende das ações do proprietário da seção 1. Tudo abaixo roda só na
homologação `criaflow-demo` (Supabase `oejdfucnvrsusdbjkfmm`, Asaas **Sandbox**). Nenhuma cobrança real, nada em produção.
Cada passo tem comando/ação, resultado esperado e evidência a guardar (sem segredos, sem dados pessoais).

## 0. Já comprovado sem credenciais (simulação local, não substitui o Sandbox)
| Camada | Teste | Resultado |
|---|---|---|
| Regras de cobrança no banco (SQL real) + núcleo do app com Asaas falso em memória | `supabase/tests/src/billing-asaas.test.ts` | 9/9 |
| **Rotas HTTP reais** (checkout, webhook, cancelamento, conciliação) + cliente HTTP real do Asaas contra servidor Asaas simulado | `supabase/tests/route/asaas-routes.int.ts` | 6/6: Pix mensal R$ 99,90, cartão anual R$ 899,10 (período 1 ano), anual suspenso recusado sem chamar o Asaas, boleto com carência → Starter → regularização, estorno, cancelamento até o fim do período, CPF inválido, chave recusada, workspace alheio 404, conciliação agendada relendo assinatura |
| Monitoramento e conciliação agendada | `ops-health.test.ts`, `reconcile-auth.int.ts` | 4/4, 3/3 |

## 1. Pré-requisitos (proprietário) — conferir com `scripts/release/preflight-homolog.sh` (somente leitura)
| # | Onde | Ação exata | Pré-checagem esperada |
|---|---|---|---|
| P1 | Vercel → `criaflow-demo` → Settings → Environment Variables → Production | `ASAAS_API_KEY` = chave do **Sandbox** (começa com `$aact_hmlg_`); `SUPABASE_SERVICE_ROLE_KEY` = Supabase homologação → Project Settings → API Keys → *Secret keys* (`sb_secret_…`; formato compatível comprovado); `ASAAS_WEBHOOK_TOKEN` substituído por valor novo de 40+ letras/números guardado pelo proprietário. Tipo **Sensitive**. Depois: Deployments → último → Redeploy | `OK Vercel: ... presente` |
| P2 | Asaas Sandbox → Integrações → Webhooks → Adicionar | URL `https://criaflow-demo.vercel.app/api/billing/asaas/webhook`; token = o valor novo definido em `ASAAS_WEBHOOK_TOKEN` no P1 (o atual é *Sensitive* e ilegível: precisa ser substituído no P1); fila ativa; eventos de **Cobrança** e **Assinatura**; versão API v3 | `OK Asaas: webhook cadastrado` |
| P3 | Supabase homologação → Authentication → URL Configuration | Site URL `https://criaflow-demo.vercel.app`; Redirect URLs: `https://criaflow-demo.vercel.app/**` | manual (painel) |
| P4 | Resend → Domains | domínio de envio com status *Verified* (DNS SPF/DKIM) | manual (painel) |
| P5 | (opcional) | autorizar reativar o **anual** só na homologação durante o teste A3 (`anual_reativar.sql`) e suspender ao fim (`anual_suspender.sql`) | — |

Evidências atuais (27/12, leitura): P1 faltando as 2 chaves; P2 0 webhooks; conta Sandbox APPROVED; `ASAAS_WEBHOOK_TOKEN`,
`CRON_SECRET`, `BILLING_RECONCILE_TOKEN`, `NEXT_PUBLIC_SITE_URL` presentes; P3 evidência anterior (26/12): links de e-mail
com origem `localhost:3000`; P4 envio a terceiros recusado (550) em 26/12.

## 2. Roteiro (executado por mim após `preflight` sem FALTA)
Workspace exclusivo: criar `beta-asaas-<data>` via convite para um e-mail de teste do proprietário. CPF/CNPJ fictício
válido do Sandbox. Antes de começar: `select app.ops_health_check()` (base) e contagem de `billing_events`.

| ID | Ação | Esperado | Evidência |
|---|---|---|---|
| E1 | Convite → cadastro → e-mail de confirmação | e-mail chega; link abre `criaflow-demo.vercel.app/auth/confirm…` (não localhost) → onboarding | host do link, captura do onboarding |
| E2 | "Esqueci minha senha" com a conta de teste | e-mail chega; link leva a `/reset-password`; nova senha funciona; senha antiga recusada | idem |
| A1 | Checkout mensal **Pix** (parcial OK em 27/12 com plano de teste revertido; ver TEST_STATUS rodada 16 — sem plano vendável ativo o app devolve `plan_unavailable`) | redireciona para `sandbox.asaas.com/i/…`; assinatura R$ 99,90 MONTHLY no painel; plano ainda Starter | id da assinatura, `subscriptions` antes/depois |
| A2 | Confirmar o Pix no Sandbox (painel do Sandbox ou `POST /v3/payments/{id}/receiveInCash`) | webhook entregue (200) → plano ativo, `current_period_end` ≈ +1 mês; reentrega do mesmo evento = `duplicate` | `billing_events` (processed), log de entregas do Asaas |
| A3 | Checkout anual **cartão** (só se P5) com cartão de teste da documentação do Sandbox | R$ 899,10 YEARLY; ativo; período ≈ +1 ano | idem |
| A4 | Checkout **boleto** em outro workspace | link do boleto; pendente não libera plano | idem |
| A5 | Estorno do A2 (`POST /v3/payments/{id}/refund` no Sandbox) | webhook → Starter na hora; nada apagado | `subscriptions`, `billing_payments` |
| A6 | Cancelar (Plano e faturamento → Cancelar) em assinatura ativa | assinatura removida no Asaas; acesso mantido até o fim do período; `cancel_at_period_end = true` | painel Asaas + `subscriptions` |
| A7 | Inadimplência: boleto com vencimento hoje, sem pagar | no dia seguinte, `PAYMENT_OVERDUE` → `past_due` com plano mantido. **Limite:** os 7 dias de carência até o Starter não cabem no teste; essa transição está provada nos testes locais (seção 0) | `subscriptions`, alerta `subscriptions_past_due` |
| A8 | Conciliação: aguardar a execução agendada (09:23 UTC) ou rodar manual com o token | `checked ≥ 1`, sem falhas; alerta `billing_reconcile_stale` fechado | resposta JSON, `ops_alerts` |
| A9 | Monitoramento | `ops_health_check()` sem alertas inesperados; eventos de cobrança sem `failed` | `scripts/ops/painel.sql` |
| R1 | Regressão | `beta-fluxos`, `comercial`, `fluxos-completos` (workspace de regressão), landing | contagens PASS/FAIL |

## 3. Critérios
- **Aprovado** só com E1, E2, A1, A2, A4, A5, A6, A8, A9, R1 sem falha (A3 se P5; A7 parcial é aceito pelo limite declarado).
- Qualquer falha de webhook/ativação/estorno = NO-GO até correção e repetição do passo.
- Ao fim: suspender o anual de novo (se P5), mover os dados de teste para a lixeira com backup, registrar a rodada em `TEST_STATUS.md`.

## 4. O que segue dependendo de decisão (fora deste plano)
Dados empresariais e revisão jurídica; orçamento de IA da fase paga; ativação do Pro V3 (irreversível); conta e autorização
do Cloudflare R2 (só então: uploads reais, migração, custo e liberação de 150 GB); toda a produção.
