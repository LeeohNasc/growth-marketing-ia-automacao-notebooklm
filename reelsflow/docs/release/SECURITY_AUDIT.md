# Auditoria de segurança: sprint final

- Data: 12/12/2026.
- Código: branch `claude/zellon-redesign` (base `dd738d9`, CI `verify` aprovado).
- Ambientes: homologação `criaflow-demo` (Supabase `oejdfucnvrsusdbjkfmm`), pilha local isolada e leitura da produção.
- Nenhum segredo neste arquivo.

## 1. Resultados

| # | Verificação | Ambiente e procedimento | Resultado |
|---|---|---|---|
| 1 | Isolamento entre workspaces e escalada de plano | Homologação. Token real do Cliente Teste 01 contra o workspace do Cliente 02 via REST, RPC e Storage (18 tentativas; script em `scratchpad/demo/iso2.cjs`, ver `TEST_RESULTS.md` §4) | **18/18 bloqueadas** |
| 2 | Leitura isolada | Homologação. Os 6 clientes, cada um com seu token | 6/6 veem só o próprio workspace e a própria assinatura |
| 3 | Autoupgrade de plano pelo navegador (`UPDATE subscriptions`, `limits`, `INSERT billing_prices/billing_events`) | Homologação | 403 em todas |
| 4 | Webhook sem assinatura | Local com Stripe configurada; homologação sem Stripe | 400 com Stripe configurada (assinatura recusada); 503 na homologação (billing desligado) |
| 5 | Webhook com assinatura real da Stripe (Stripe CLI) | Local e Stripe Sandbox | ver `STRIPE_VALIDATION.md` |
| 6 | CSP | Homologação, 10 telas | 0 violações; cabeçalho presente (12/12) |
| 7 | Dependências | `pnpm audit --prod` | **0 vulnerabilidades conhecidas** |
| 8 | Supabase Advisors (security) | Homologação | ver §2 |
| 9 | Cookies `Secure`, revogação de sessão, timeout do Auth | Homologação | aprovado no sprint anterior (commit `436baea`) |
| 10 | Rate limit de login, cadastro e recuperação | Código + migration 24 | HMAC com `AUTH_RATE_SECRET`; sem o segredo, o limite por e-mail é desligado de propósito |
| 11 | Segredos no repositório e nos commits | revisão do diff do sprint | nenhum |

## 2. Supabase Advisors (homologação) e triagem

| Alerta | Quantidade | Triagem |
|---|---|---|
| RLS ligada sem política (INFO) | 14 | **Intencional.** Tabelas só de servidor (`billing_*`, `social_account_tokens`, `oauth_states`, `usage_ledger`, `worker_heartbeats`…), com `revoke` para `anon` e `authenticated`. O teste nº 3 confirma 403. |
| `SECURITY DEFINER` executável por `anon` | 4 | Revisado: `billing_catalog` (preços públicos), `data_deletion_status` (código opaco), `invitation_preview` (token opaco) e `auth_rate_check` (chaves em HMAC; quem chama direto não consegue calcular a chave de outra pessoa). |
| `SECURITY DEFINER` executável por `authenticated` | 51 | RPCs do produto, com checagem de associação ao workspace dentro da função. 7 delas foram testadas contra outro workspace e todas deram 403 (`permission denied`). |
| Proteção contra senhas vazadas desligada | 1 | **P2.** Ligar em *Auth → Password security*. Pode depender do plano pago; não verifiquei. |

## 3. Achados

| ID | Severidade | Achado | Ação mínima |
|---|---|---|---|
| S1 | **P1** | Na conta Stripe de **teste**, o único endpoint de webhook aponta para `reelsflow-homolog.vercel.app` (projeto que não existe mais na Vercel) e leva na URL um parâmetro `x-vercel-protection-bypass`. Isso é um segredo de bypass da proteção de deploy, visível a quem acessa o painel da Stripe e aos logs de entrega. O projeto `reelsflow` da Vercel tem 1 segredo de bypass ativo. | Você: na Vercel `reelsflow` → *Deployment Protection* → revogar ou regenerar o bypass. Na Stripe (teste) → apagar o endpoint antigo. Não copio o valor para nenhum documento. |
| S2 | P2 | O limite de exportação de dados usa `sha256(user id)` sem HMAC. Quem souber o UUID de outra pessoa pode esgotar o limite de exportação dela (1 por janela). | Trocar para HMAC com `AUTH_RATE_SECRET`. Baixo impacto: o UUID não é público. |
| S3 | P2 | Proteção contra senhas vazadas desligada. | Ver §2. |
| S4 | P1 (infra) | Produção no plano **Free** do Supabase: pausa por inatividade, limite de ~94 req/s medido na homologação idêntica e backup gerenciado não confirmado. | Decisão de custo, sua (`PRODUCTION_CHECKLIST.md` §1). |
| S5 | P3 | `delete-account` e `meta-data-deletion` da produção diferem do repositório só no comentário de marca. | Reimplantar na janela (opcional). |
| S6 | P2 | Assinatura duplicada (duas abas, checkout antigo) é **cobrada** antes de o webhook cancelá-la; o cancelamento não reembolsa (validado na Stripe Sandbox, `STRIPE_VALIDATION.md` §4.2). | Curto prazo: monitorar `billing_events.note = 'assinatura duplicada cancelada'` e reembolsar no painel. Depois do lançamento: reembolso automático da fatura da duplicada. |

## 4. Não verificado (limitações)

- Testes de intrusão externos (DAST), fuzzing de upload com arquivos maliciosos além das validações de MIME, tamanho e `sha256` já cobertas pelos testes de banco, e revisão das configurações de Auth da **produção**, cujo painel eu não acesso.
- SMTP: o envio real de e-mail não foi testado. O Supabase recusa `@exemplo.test` como endereço inválido, e e-mail real exige uma caixa sua.
