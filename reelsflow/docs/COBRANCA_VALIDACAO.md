# Validação dos PRs de cobrança (#14, #15, #16) — 02/12/2026

Sem merge, sem deploy, sem migration em produção. Consultas à produção: **somente leitura**.

## 1. Dependências e ordem
```
main ← #14 claude/criaflow-billing-planos   (migration 21: catálogo, entitlements, quotas)
         ← #15 claude/criaflow-billing-stripe  (migration 22: checkout, webhooks, reconciliação)  depende de 21
              ← #16 claude/criaflow-billing-gestao (migration 23: portal, cancelar/reativar, painel) depende de 22
```
- Merge **nesta ordem**. Depois do merge do #14 na main, mudar a base do #15 para `main` (e atualizar a branch);
  idem #16 após o #15. Com squash, é provável precisar de `git merge origin/main` na branch seguinte.
- Migrations aplicadas em produção **uma de cada vez, na ordem 21 → 22 → 23**, nunca com `db push`.
- Independentes destes PRs: #10 (exportação LGPD), #11 (limite da reconciliação), #12 (reenvio de confirmação),
  #13 (conexão Zernio). #13 passa pelo mesmo gatilho de limite de contas da migration 21 (sem conflito de código).
- A migration 20 (analytics) e a 19 (contagem Meta) **não** estão em produção; 21–23 não dependem delas
  (testado: 21→22→23 aplicadas sobre o estado de produção e, depois, 19 e 20, sem erro).

## 2. CI (último commit de cada PR)
Ver tabela no relatório da sessão; workflow `verify` (typecheck, lint, unit, banco, E2E).

## 3. Compatibilidade com o histórico de produção (leitura em 02/12)
| Item | Produção | Conclusão |
|---|---|---|
| Migrations aplicadas | 13 (até `overdue_draft_fixes`, versões com timestamps diferentes do repositório) | 21–23 não usam o número de versão; aplicar manualmente |
| `subscriptions` | 2 linhas, ambas `starter`; nenhum `limits` manual; sem colunas Stripe | sem dado a migrar; nenhum `pro` (a v1 ativa do Pro é o legado) |
| Tabelas `billing_*` / `usage_ledger` | inexistentes | sem conflito |
| Funções substituídas pela 21 (`plan_defaults`, `workspace_limits`, `workspace_usage`, `limit_error`, `enforce_media_limits`, `create_invitation`, `audit`) | hash idêntico ao do repositório | compatível |
| `app.enforce_account_limits` | difere só por **uma linha de comentário** (lógica idêntica) | compatível |
| Gatilhos em `publication_jobs`, `media_assets`, `workspace_invitations`, `subscriptions` | só os do repositório | a 21 acrescenta 4 gatilhos novos, sem colisão de nome |
| Restrição `subscriptions_plan_check` | existe | a 21 troca por FK para `billing_plans` |

Rollbacks: `docs/rollback/2026120300002{1,2,3}_down.sql`, testados em Postgres efêmero (schema após migration +
rollback idêntico ao de antes: diff de `pg_dump` = 0 linhas; reaplicação sem erro). Cada rollback recusa rodar
se houver dados que dependam dele (planos novos em uso, assinaturas Stripe vinculadas).

## 4. Revisão
### Segurança e isolamento entre workspaces
- Navegador nunca envia `price_id`, cliente ou assinatura; `workspace_id` vale só após RLS + `can_manage_billing` no banco.
- Funções `billing_*`, `quota_*` e `billing_manage_context`: só `service_role` (testado: chamadas como usuário → 42501).
- `billing_prices`, `billing_events`, `billing_checkout_sessions`, `usage_ledger`: sem acesso de cliente; IDs da Stripe
  ocultos em `subscriptions` (grants por coluna).
- Webhook: vínculo pelo cliente criado no servidor; metadados de outro workspace recusados; preço fora do catálogo ou
  de outro modo não libera nada; faturas listadas só do cliente do workspace (testado).
- Rotas POST: mesma origem (CSRF), sessão, `workspace` em formato UUID; reconciliação com token ≥ 32 caracteres em
  tempo constante; `STRIPE_API_BASE` (teste local) só com chave de teste e host local.
### Concorrência nas quotas
- Trava `pg_advisory_xact_lock` por workspace+métrica em reserve/commit/release; 20 reservas simultâneas com limite 3
  → 3 aceitas (testado). Contas sociais e assentos com trava própria (6 conexões simultâneas com limite 2 → 2).
- Chave idempotente por `(workspace, métrica, chave)`: retentativas do worker e repetições não contam de novo; a
  mesma chave em outro workspace é outra reserva (testado).
### Idempotência dos webhooks
- `billing_events` por `event_id`; mesmo evento entregue 5× ao mesmo tempo → processado uma vez, 1 auditoria de
  troca de plano; demais respostas 200 "duplicate" ou 409 (em andamento; a Stripe reenvia) (testado).
- Eventos diferentes simultâneos da mesma assinatura → estado final consistente (linha travada + leitura mais antiga
  descartada) (testado). Evento antigo não reativa assinatura cancelada (estado sempre relido na Stripe).

### Achados (não bloqueantes; registrados)
| Achado | Risco | Tratamento |
|---|---|---|
| Limite de 10 checkouts/min é por instância (memória) | baixo: o banco já impede sessão duplicada | aceitar; WAF/edge se necessário |
| Sessão `creating` com mais de 2 min é marcada como falha e uma nova pode ser criada | baixo: só se a Stripe demorar > 2 min; as duas sessões teriam chaves distintas | monitorar; a 2ª assinatura paga é cancelada pelo webhook |
| `quota_commit` sem reserva prévia não bloqueia | intencional: o trabalho já foi feito | documentado |
| Cards renderizados e exportações do Split viram `media_assets` e contam em `uploads_month` | decisão de produto | pendente (seção 6) |
| Lista de faturas chama a Stripe a cada abertura da tela (owner/admin) | custo/latência baixos | cache curto se necessário |

## 5. Cobrança ainda NÃO protegida por permissão/limite
| Item | Situação |
|---|---|
| `workspaces` (quantidade por cliente) | no catálogo, **não aplicado** (`create_workspace` sem limite) — exige decidir cobrança por workspace × conta |
| Recursos por plano (`editor_advanced`, `split_screen`, `auto_captions`, `analytics_advanced`, `reports_export`, `approvals`, `ai_*`) | `app.has_feature` existe; **nenhuma tela ou função bloqueia** — todos os planos usam tudo |
| `video_processing_minutes_month`, `ai_credits_month`, `reports_exports_month` | motor pronto; **sem consumidor** (render do Split é no navegador; IA e relatórios não existem) |
| `publications_month`, `uploads_month` | aplicados, mas **nenhuma versão ativa define valor** → sem limite até aprovação |
| Business/Pro v2/Premium | em rascunho; sem preço; não vendáveis |
| Reconciliação agendada | rota pronta; **agendador não configurado** |

## 6. Exige Stripe sandbox real
- Checkout hospedado real (cartões 4242 aprovado, 4000 0000 0000 9995 recusado, 3DS, pagamento pendente).
- Entrega real dos webhooks a um endpoint público de homologação (assinatura, reenvio, ordem).
- Portal: configuração (`scripts/stripe-portal-setup.mjs`, não executado), troca com prorrateamento, redução agendada,
  cancelamento no fim do período, atualização de cartão, faturas.
- Renovação, falha de renovação e `past_due` com test clocks.
- Moeda BRL fixa (Adaptive Pricing desligado) e textos dos produtos na Stripe.

## 7. Exige decisão comercial
Preços (mensal/anual) · limites de cada plano · recursos por plano · política de troca/prorrateamento · carência de
`past_due` e regras de novas tentativas · reembolso de assinatura duplicada · política acima do limite após downgrade
(hoje: só bloqueia novas criações) · se renders/exportações contam como upload · cobrança por workspace ou por conta
(agências) · período de teste (trial) · meios de pagamento (cartão/boleto/Pix) · impostos e nota fiscal · termos de uso e
política de cancelamento/reembolso.
