# Zellon AI — Resultados de testes (sprint final, 12/12/2026)

Regra deste arquivo: cada linha diz **ambiente, commit, data, comando, resultado e limitação**. "Não executado" e "bloqueado" aparecem como tais.

**Commit do app:** `dd738d9`. Depois dele só entram documentação e `scripts/release/stripe-sandbox-prices.mjs`, sem mudança de código do app. Por isso a regressão automatizada do sprint final continua válida para este commit.

**Ambientes**

| Sigla | Ambiente | Detalhes |
|---|---|---|
| **H** | Homologação | https://criaflow-demo.vercel.app, Supabase `oejdfucnvrsusdbjkfmm` (sa-east-1, Free), 35 migrations, `worker-tick` v8 |
| **L** | Pilha local isolada | Supabase local (35 migrations) + `next start` + Stripe Sandbox real + Stripe CLI |
| **P** | Produção | **somente leitura**: nada foi alterado |

## 1. Regressão automatizada

| Verificação | Amb. | Commit | Data | Comando | Resultado | Limitação |
|---|---|---|---|---|---|---|
| CI `verify` | GitHub Actions | `dd738d9` | 12/12 | workflow do PR #35 | **sucesso** (2 execuções) | — |
| Tipos e lint (web, worker) | L | `f29875a` | 12/12 | `pnpm -r tsc`, `pnpm lint` | OK | — |
| Domínio / conectores | L | `f29875a` | 12/12 | `pnpm --filter domain test`, conectores | 153/153 · 79/79 | — |
| Banco (RLS, RPCs, quotas, billing) | L | `f29875a` | 12/12 | suíte SQL do repositório | **243/243** | — |
| Worker | L | `f29875a` | 12/12 | `deno test` | 153 + 5 pulados | os pulados dependem de rede externa |
| E2E | H | `f29875a` | 12/12 | `f91b` (Playwright) | **25/25** | — |
| Navegação / alcance | H | `f29875a` | 12/12 | `f0nav`, `f0reach` | **61/61 · 18/18** | — |
| Migrations 19→35→19→35 | L | `f29875a` | 12/12 | cadeia up/down/up | esquema idêntico | — |
| `apply-pending.sh` | L | `2843a23` | 12/12 | aplicar 17 e reexecutar | 17/17; reexecução = 0 | não executado em P |
| `apply-pending.sh` (19–40) | L | 14/12 | 14/12 | histórico 1–17 → aplicar e reexecutar; ref errado | **22/22**; reexecução = 0; ref errado → saída 2 | não executado em P |
| Migrations 1→40→19→40 | L | `09e90c2` | 14/12 | `rollback-chain.sh` | esquema idêntico, catálogo 856 = 856 (downs 36–40 novos) | — |
| Banco (RC1) | L | `09e90c2` | 14/12 | `pnpm test:db` | **281/281**; worker 153 + 5 pulados | — |
| Assistente simulado (RC1) | L | `09e90c2` | 14/12 | `assistant-simulated.cjs` | **107/107** (inclui trava de pedidos/min) | — |
| IA simulada (RC1) | L | `09e90c2` | 14/12 | `ai-simulated.cjs` | **64/64** | — |
| Tipos, lint, unitários (RC1) | L | `09e90c2` | 14/12 | tsc, lint, domínio, conectores, raiz | OK · 0 avisos · 195 · 79 · 7 | — |
| E2E (RC1) | L | `09e90c2` | 14/12 | `pnpm test:e2e` | **82 passaram / 4 pulados** | os pulados: cobrança no projeto móvel |
| Dependências (RC1) | L | `09e90c2` | 14/12 | `pnpm audit --prod` | 3 achados (cross-spawn) → **0** após override 7.1.2 | — |
| Backup e restauração isolada (RC1) | L | `09e90c2` | 14/12 | `backup-restore-verify.sh` (origem: banco local) | **COMPROVADA**; 86 tabelas idênticas | origem nunca é a produção |
| Dependências | L | `dd738d9` | 12/12 | `pnpm audit --prod` | **0 vulnerabilidades** | — |

## 2. Cobrança — Stripe Sandbox real (detalhes em `STRIPE_VALIDATION.md`)

| Verificação | Amb. | Data | Comando | Resultado | Limitação |
|---|---|---|---|---|---|
| Starter, Business, Pro e Premium mensais | L | 12/12 | `sbx.cjs` | **4/4** | pagamento pela API com `pm_card_*`. O envio do cartão na página hospedada é bloqueado pelo proxy desta sessão |
| Anual (Business, Pro) | — | 12/12 | — | **bloqueado** | não existe preço anual na Stripe |
| Recusa, 3DS | L | 12/12 | `sbx.cjs` | 2/2 | — |
| Duplicidade, upgrade, downgrade, cancelar, reativar | L | 12/12 | `sbx.cjs` | 5/5 | a duplicada é cobrada antes de cancelada (P2) |
| Portal | L | 12/12 | `sbx.cjs` | **parcial** | redireciona; a página não renderiza neste contêiner |
| Renovação, falha → `past_due`, encerramento | L | 12/12 | `clock.cjs` (Test Clock) | 3/3 | uma asserção falhou por corrida de tempo; o estado foi confirmado depois em `billing_events` |
| Idempotência, fora de ordem, conciliação | L | 12/12 | `stripe events resend`, `/api/billing/reconcile` | 6/6 | — |
| Webhook sem assinatura | L / H | 12/12 | `curl -X POST` | 400 (L) / 503 (H, sem `STRIPE_WEBHOOK_SECRET`) | H não tem as variáveis Stripe (B1) |

## 3. Auth e isolamento

| Verificação | Amb. | Data | Resultado | Limitação |
|---|---|---|---|---|
| Configuração do Auth | H | 12/12 | cadastro habilitado; confirmação de e-mail obrigatória (`mailer_autoconfirm=false`) | — |
| Cadastro → confirmação → login → onboarding | L | 12/12 | **PASS**: o cadastro pela interface pede confirmação; depois de confirmado, o login leva ao onboarding e o workspace é criado | confirmação feita por SQL na pilha local; **e-mail real não testado** |
| Recuperação de senha | H | 12/12 | `/recover` para `@exemplo.test` → 400 `email_address_invalid` | **não validado**: exige SMTP próprio e caixa real (A7) |
| 6 clientes, cada um vê só o seu workspace e a sua assinatura | H | 12/12 | **6/6** | — |
| Acesso cruzado e escalonamento (RPCs de outro workspace, inserts, storage, logs de auditoria, tokens, auto-upgrade de plano) | H | 12/12 | **18/18 bloqueados** (`iso2.cjs`) | — |
| Cookies de sessão com `Secure`, revogação de sessão, timeout | H | sprint anterior | aprovado (commit `436baea`) | não reexecutado nesta rodada; sem mudança de código |
| Limite de tentativas do Auth | H | 12/12 | HMAC com `AUTH_RATE_SECRET` | — |
| CSP | H | 12/12 | **0 violações** em 10 telas | — |

## 4. Interface e responsividade

| Verificação | Amb. | Data | Comando | Resultado | Limitação |
|---|---|---|---|---|---|
| 20 telas × 5 resoluções (1920×1080, 1366×768, 768×1024, 390×844, 360×800) | H | 12/12 | `resp.cjs` | **95/95** telas reais sem estouro horizontal nem erro de console | `create/studio` sem ID não é rota (a válida é `create/studio/[id]`) |
| Landing nas 5 resoluções | H | 12/12 | `land.cjs` | **5/5** (200, sem estouro, 0 erros) | — |
| Idioma | H | 12/12 | inspeção | só **PT-BR** (`html lang="pt-BR"`) | **não há versão em inglês** |

## 5. Carga (cliente nos EUA → Vercel gru1 → Supabase sa-east-1 Free)

| Cenário | Requisições | Taxa | p50 | p95 | Erros | Observação |
|---|---|---|---|---|---|---|
| App, 10 usuários | 236 | 7,9 req/s | 1.251 ms | 2.203 ms | **0%** | — |
| App, 25 usuários | — | 2,1 req/s | 6.002 ms | 27.299 ms | **7,8%** | interrompido (critério > 5%) |
| App, 50 e 100 usuários | — | — | — | — | — | **não executado** |
| Supabase REST direto, 10 conexões | — | 47 req/s | — | 274 ms | 0% | — |
| Supabase REST direto, 25 conexões | — | 94 req/s | — | 338 ms | 0% | — |
| Supabase REST direto, 50 conexões | — | 94 req/s | — | 784 ms | 0% | — |

Nos logs do Supabase não houve 5xx nem 429.

**Interpretação.** O Supabase Free satura em cerca de 94 req/s. Cada página do app faz cerca de 12 chamadas, o que dá um teto de **cerca de 8 páginas/s**.

**Não há evidência para declarar capacidade para 25, 50 ou 100 clientes simultâneos.** Os erros a 25 usuários foram redirecionamentos 307 sob latência alta, e a origem do teste (EUA) soma latência.

**Limitação:** o teste simula uso concorrente contínuo, não clientes reais, que usam o app de forma intermitente.

## 6. Integração Zernio

| Verificação | Amb. | Data | Resultado | Classificação |
|---|---|---|---|---|
| Chave da Zernio válida | API real (leitura) | 12/12 | `GET /profiles` 200 (2 perfis); `GET /accounts` 200 (1 conta Instagram ativa) | **conexão real validada (leitura)** |
| Publicação | H | — | worker real com contas **simuladas**: publicação, falha e nova tentativa | **integração simulada** |
| Publicação real | — | — | **não executada** | depende de autorização explícita (B4) |
| Edge Function `zernio-connect` | — | 12/12 | **não implantada** em nenhum ambiente | conexão de conta pelo próprio cliente indisponível até a implantação |

## 7. Backup e restauração

Ver `BACKUP_RESTORE.md`.

| Verificação | Amb. | Resultado |
|---|---|---|
| Restauração local reproduzida | L | OK |
| Rollback 35→19→35 | L | idêntico |
| Backup da produção | P | **NÃO EXECUTADO**: depende do responsável (A5) |
