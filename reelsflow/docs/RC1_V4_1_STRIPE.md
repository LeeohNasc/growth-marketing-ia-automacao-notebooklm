# RC1 V4.1 — Stripe (A4)

Regra: só mocks/Test Mode; nenhuma cobrança. Homolog **não tem** chaves Stripe configuradas (verificado pelos nomes de env) → Test Mode real **BLOQUEADO**; validação feita pelos testes com Stripe simulada contra o banco real.

| Cenário | Resultado | Teste (`supabase/tests/src/billing-stripe.test.ts`) |
|---|---|---|
| Checkout só owner/admin; plano/preço inválido não abre | PASS | "checkout" (6 testes) |
| Clique repetido / concorrente → uma sessão | PASS | "clique repetido / reenvio" |
| Webhook assinado: corpo alterado, segredo errado, sem cabeçalho, assinatura antiga (>300 s) | PASS | "assinatura do webhook" |
| Ativação só pelo servidor, só no workspace da compra | PASS | "webhook: ativação…" (por plano) |
| Pagamento pendente/expirado/cancelado não libera; pendente confirmado libera | PASS | 2 testes |
| Evento duplicado; mesmo evento 5× simultâneo → aplicado uma vez | PASS | 2 testes |
| Fora de ordem, renovação, falha de pagamento, carência, cancelamento | PASS | "fora de ordem…" |
| Upgrade/downgrade pelo portal → limites mudam; nada é apagado | PASS | gestão + billing-catalog |
| Bloqueio de recursos após cancelamento/downgrade | PASS | "cancelamento com contas acima do Starter" |
| Reconciliação Stripe ↔ banco (evento perdido) | PASS | "evento perdido: a reconciliação relê a Stripe" |
| Falha de banco no meio do evento → 500, nada parcial | PASS | 1 teste |
| `livemode` recusado nesta versão | PASS | 1 teste |
| Checkout real em Test Mode | **BLOCKED** | sem chaves de teste em homolog |

Riscos: cobrança errada — nenhum caminho conhecido nos testes. Dependência externa: comportamento real da Stripe (formatos de evento) só confirmado com Test Mode.

Próxima ação: se a beta incluir assinatura, configurar **chaves de Test Mode** em homolog (aprovação sua; sem cartão real — cartões de teste da Stripe) e rodar o roteiro de 6 passos (checkout, webhook, upgrade, downgrade, falha `4000000000000341`, cancelamento). Se a beta for sem cobrança, manter BLOCKED e registrar.
