# CriaFlow — Release Candidate 1 (RC1)

Data: 02–03/12/2026 · Branch de integração: `claude/criaflow-integracao-rc` (base `main` 739f82a) · **Não fazer merge desta branch**:
ela só prova que os 9 PRs funcionam juntos; o caminho para a `main` é o merge de cada PR, na ordem do runbook.

## Situação em quatro camadas
| Camada | Estado |
|---|---|
| Código pronto e **integrado na `main`** (Gate A concluído em 03/12; detalhes em `docs/GATE_A_INTEGRACAO.md` §10) | **sim** |
| Integração local validada (todos os PRs juntos, Supabase local, Stripe e Zernio simuladas) | **sim** |
| Homologação externa (Stripe sandbox real, Zernio real, publicação real, e-mail real) | **pendente** |
| Produção | **inalterada** — nenhum deploy, migration, segredo ou configuração; Gates B–G pendentes de autorização (`docs/RUNBOOK_IMPLANTACAO.md`) |

## 1. Versão e commits
| PR | Branch | Commit | Conteúdo |
|---|---|---|---|
| #17 | `claude/criaflow-historico-migrations` | 71b972d | diagnóstico do histórico de migrations + trava de regressão |
| #10 | `claude/criaflow-exportacao-dados` | a5c3c4e | exportação LGPD (formato 2: sanitização recursiva, paginação) |
| #11 | `claude/criaflow-reconciliacao-limite` | 3bf4843 | limite da reconciliação que falha |
| #12 | `claude/criaflow-reenvio-confirmacao` | f307143 | reenvio do e-mail de confirmação |
| #13 | `claude/criaflow-conexao-redes` | aa020b4 | conexão de redes via Zernio (desligada por padrão) |
| #18 | `claude/criaflow-limite-auth` | 2f09a5e | limite de tentativas de autenticação (migration 24) |
| #14 | `claude/criaflow-billing-planos` | 27093ce | catálogo, entitlements, quotas (migration 21) |
| #15 | `claude/criaflow-billing-stripe` | 19f4d30 | checkout, webhooks, reconciliação (migration 22) |
| #16 | `claude/criaflow-billing-gestao` | 4253a7f | portal, cancelar/reativar, painel (migration 23) |

Ajuste feito só na integração (repetir ao fazer o merge de #12 e #18): reenvio de confirmação passa pelo limitador.

## 2. Funcionalidades
**Implementadas e validadas localmente:** exportação de dados (RLS real, 22 verificações); reenvio de confirmação
(mesma resposta para pendente/confirmado/inexistente); limite de reconciliação; conexão Zernio pelo cliente (interruptor);
limite de tentativas de login/cadastro/recuperação/reenvio/exportação; catálogo versionado de planos e quotas com
reserva/consumo/estorno; checkout mensal/anual, webhooks idempotentes, reconciliação; portal, cancelar/reativar, faturas;
painel "Plano e faturamento".

**Bloqueadas ou incompletas:** preços e limites comerciais (nenhum cadastrado); bloqueio por recurso de plano
(`has_feature` sem uso); limite de quantidade de workspaces; quotas de IA/processamento/relatórios sem consumidor;
escolha de plano dentro do onboarding (existe só na tela de plano); conexão Zernio dependente de confirmação comercial;
CAPTCHA no Auth (opção do Supabase, não configurada).

## 3. Testes (branch de integração, 02–03/12)
| Suíte | Resultado |
|---|---|
| typecheck + lint (monorepo) | ok |
| domínio / conectores / scripts | 100 / 79 / 3 |
| banco (RLS, cobrança, quotas, auth-rate) | 189/189 |
| worker (integração: publicação, retentativa, reconciliação, lease, exclusão de conta) | 131 + 5 skipped |
| Deno `zernio-connect` (Zernio falsa + Postgres local) | 2/2 |
| E2E (build com env de CI) | 82 + 4 skipped |
| Cobrança ponta a ponta (app real + Supabase local + Stripe simulada com webhook assinado) | 20/20 |
| Zernio na tela de Contas (interruptor ligado) | 8/8 |
| Exportação LGPD com RLS real | 22/22 |
| Login com limite (9ª tentativa bloqueada; outro IP entra) | 4/4 |
| Reenvio de confirmação (3 casos, mesma mensagem; Auth 200/200/200) | ok |
| Recuperação: sem segredo só por IP (11ª bloqueada); com segredo, abuso direto da função não afeta a vítima | ok |
| UX: 15 telas × claro/escuro × 1280/390 — status 200, axe 0, sem rolagem lateral | 60/60 |
| Simulação das migrations 19–24 sobre schema de produção com dados sintéticos | ok (ver §8) |

## 4. Desempenho (medido; ambiente: container Linux 4 vCPU, 16 GB, Postgres 16 local, `next start` local)
| Medida | Resultado | Método |
|---|---|---|
| Aplicação das migrations | 19: 38 ms · 20: 34–47 · 21: 111–122 · 22: 87–103 · 23: 38–52 · 24: 47–69 | `rc-migrations-sim.sh`, 60 workspaces, 3.000 jobs, 2.400 mídias |
| Custo dos gatilhos de quota (21) | 4.200 transições de job: 324–457 ms sem × 546–642 ms com (≈ +0,05 ms/transição) | 3 execuções cada, transação desfeita |
| Tempo de resposta (mediana de 5, servidor local) | plano e faturamento 59 ms · contas 33 · biblioteca 60 · calendário 37 · minha conta 31 | Playwright `request`, 1 aquecimento descartado |
| Memória do `next start` após os testes | 88 MB RSS | `ps` |
| Concorrência | 20 reservas simultâneas (limite 3) → 3; 30 logins simultâneos (limite 8) → 8; mesmo webhook 5× ao mesmo tempo → 1 processamento; 6 conexões de conta (limite 2) → 2 | testes de banco |
Não representa a produção (rede, região e plano do Supabase diferentes). Nenhum gargalo comprovado exigiu correção.

## 5. Segurança — correções desta fase e pendências
Corrigido: exportação (sanitização recursiva de JSON, e-mails de terceiros, tokens em texto; paginação até 50 mil linhas;
erros parciais no topo; links de 2 h; limite global); autenticação (IP do visitante enviado ao Supabase; HMAC nas chaves
com `AUTH_RATE_SECRET`; sem limite só-por-e-mail sem segredo; bucket de exportação); quotas (backfill de reservas).
Pendente: ligar IP forwarding no Supabase e definir `AUTH_RATE_SECRET` (Gate E); CAPTCHA se houver abuso; validação
jurídica da exportação (LGPD); revisão do Stripe sandbox; `SUPABASE_SERVICE_ROLE_KEY` na Vercel aumenta o impacto de um
vazamento do servidor (necessária para a cobrança).

## 6. Migrations necessárias
19, 20 (já na `main`), 21, 22, 23 (cobrança), 24 (auth). Ordem e rollback no runbook. Histórico divergente: diagnóstico
no #17 (11/13 idênticas; 2 com diferença sem efeito no estado final).

## 7. Configuração de ambiente
Ver Gate E do runbook. Novas variáveis (somente servidor): `AUTH_RATE_SECRET`, `SUPABASE_SERVICE_ROLE_KEY`,
`STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_PORTAL_CONFIGURATION`, `BILLING_RECONCILE_TOKEN`,
`ZERNIO_SELF_CONNECT`, `APP_URL` (Edge Function). Obsoletas no preview: `STRIPE_PRICE_*`.

## 8. Integridade (simulação, dados sintéticos)
Antes × depois de 19–24: contagens, md5 de assinaturas/jobs/contas, **limites efetivos de todos os workspaces** e RLS
idênticos. Rollback 24→20 e reaplicação: sem diferença. Backfill da 21: 1.200 reservas para jobs agendados.

## 9. Dependências externas
Stripe (sandbox; depois conta de produção e dados fiscais) · Zernio (plano multi-cliente e OAuth hospedado) ·
Supabase (IP forwarding, backups, eventualmente CAPTCHA) · Vercel (variáveis, cron) · provedor de e-mail do Auth
(entregabilidade não testável localmente).

## 10. Custos operacionais
**Não estimados com números**: dependem dos planos contratados (Supabase, Vercel, Zernio) e dos preços da Stripe,
nenhum verificado nesta fase. Acréscimos desta versão: escrita por transição de publicação no `usage_ledger` (medida
acima), uma chamada ao banco por tentativa de autenticação, chamadas à Stripe ao abrir a tela de faturamento
(owner/admin) e uma reconciliação diária.

## 11–12. Implantação e rollback
`docs/RUNBOOK_IMPLANTACAO.md` (Gates A–G; rollback por migration, worker v7 e deployment anterior da Vercel).

## 13. Critérios de aprovação para homologação
CI verde na `main` após os merges · diagnóstico de produção antes/depois idêntico (exceto tabelas novas) · worker
saudável por 1 h · preview aprovado nos fluxos do §3 · Stripe sandbox com checkout, webhook, portal e falha de pagamento
reais · uma publicação real controlada · nenhuma regressão no envio/agendamento existente.

## 14. Checklist pós-deploy
Heartbeat e cron · 0 `tick failed` · `auth_rate_limits` crescendo só com tentativas reais · erros 5xx nas rotas
`/api/billing/*` e `/account/export` = 0 · `billing_events` sem `failed` · `usage_ledger` sem reservas presas além do TTL ·
login/cadastro/recuperação funcionando · exportação baixando · tela de plano sem erro.

## Classificação
**Aprovado com ressalvas** para homologação técnica. **Não recomendado** para lançamento comercial até as
pendências dos Gates E–G.
