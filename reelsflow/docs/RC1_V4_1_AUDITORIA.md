# RC1 V4.1 — Auditoria (inventário, Migration 40, regressão)

Data: 15/12/2026 · Branch `claude/zellon-redesign` · Base auditada: `f859db8` + correções locais desta auditoria (commit seguinte).
Regra: nada em produção; nenhuma migration remota aplicada nesta etapa; nenhuma API paga chamada.

## 1. Inventário real

| Item | Estado | Evidência |
|---|---|---|
| Branch/HEAD | `f859db8` = origin; PR #35 **aberto, draft, não mergeado** (184 commits, 595 arquivos) | `gh api …/pulls/35` |
| Migrations locais | 01–43 + **44 nova (somente local)** | `supabase/migrations/` |
| Homologação (`oejdfucnvrsusdbjkfmm`) | 40 (`ai_requests_per_minute`), 41, 42, 43 (`studio_transcripts`) aplicadas; 44 **não** | `list_migrations` (homolog) |
| Produção (`mxeazufhstmdvpvhfjhw`) | **Desconhecido** — leitura de migrations negada à ferramenta | BLOQUEADO |
| Deploy homolog | `criaflow-demo-4xhj8o59j` (commit `f859db8`) | Vercel |
| Env homolog (só nomes) | AUTH_RATE_SECRET, ENABLE_SIMULATED_ACCOUNTS, GROQ_API_KEY (production), NEXT_PUBLIC_*, ZERNIO_SELF_CONNECT. **Sem** STRIPE_*, SUPABASE_SERVICE_ROLE_KEY, TRANSCRIBE_ENABLED, AI_SERVER_KEY | API Vercel (valores não lidos) |
| M5 em homolog | rota 503 `disabled`; banco `enabled=false`, teto 600, usado 0, 0 jobs, 0 transcrições | consulta de leitura |

Classificação:

| Área | Classe |
|---|---|
| RPM global (mig 40) — concorrência | CONCLUÍDO E VERIFICADO (local) |
| RPM global — proteção contra chamada direta | **FALHA encontrada** → corrigida localmente (mig 44): IMPLEMENTADO, MAS NÃO VALIDADO em homolog |
| Regressão automatizada | CONCLUÍDO E VERIFICADO (ver §3) |
| Stripe | PARCIAL (mocks completos; Test Mode real BLOQUEADO — sem chaves em homolog) |
| Beta 5 contas | BLOQUEADO (exige aprovação: cria dados persistentes em homolog) |
| Estado de produção | BLOQUEADO (sem leitura) |

## 2. Migration 40 (RPM global)

**Como:** Postgres local com as 43 migrations (`/tmp/rfpg-local`), teste novo `supabase/tests/src/ai-abuse.test.ts` com pool de 40 conexões reais.

| Verificação | Resultado | Evidência |
|---|---|---|
| 30 reservas **simultâneas** (usuários distintos), limite 8/min | **PASS** — exatamente 8 aceitas, 22 `provider_busy` | ai-abuse.test |
| 20 sessões paralelas do **mesmo** usuário, limite 6/min | **PASS** — exatamente 6 (sem bypass por múltiplas sessões) | ai-abuse.test |
| Atomicidade | **PASS** — trava consultiva global + `security definer`, `search_path=''` | código + testes |
| 429 do provedor | **PASS** — 1 nova tentativa respeitando Retry-After; 5xx/timeout não repetem | testes existentes (ai.test, rota) |
| Reserva órfã (timeout/queda) | **PASS** — `stale_after` 2 min libera | ai.test |
| Homolog × produção | **PASS** por isolamento físico (projetos Supabase distintos; `ai_settings` por banco) | — |
| **Chamada direta das RPCs pela API REST** | **FAIL (Alta)** | ver abaixo |

### Falha: as RPCs de cota eram executáveis por qualquer usuário autenticado
`ai_begin`/`ai_finish` (e `transcribe_begin`) são `security definer` com `EXECUTE` para `authenticated`. O servidor as chama com a sessão do usuário — logo o próprio usuário também consegue chamá-las direto (`POST /rest/v1/rpc/ai_finish`).

Demonstração **local** (não reproduzida em homolog porque bloquearia a IA de todos pelo resto do dia):
- atacante: `ai_begin` → `ai_finish(cost_micros=100 000 000, tokens 1M+1M)` → `finished`;
- vítima antes: `ok:true`; vítima depois: `{"ok": false, "reason": "budget_exhausted"}` (orçamento global 2 000 000).
- variante: reservas com `est_requests=20`/`est_tokens=200 000` ocupam o RPM/tokens globais.

Impacto: **negação de serviço da IA para toda a plataforma** por 1 dia; **sem** vazamento de dados e **sem** gasto real (nada vai ao provedor). Classificação: **Alta**, não crítica. Bloqueia beta pública.

### Correção (local): Migration 44 — chave do servidor, privilégio mínimo
`supabase/migrations/20261221000044_server_key_quota_rpcs.sql` + `docs/rollback/20261221000044_down.sql`:
- lógica atual movida para o schema `app` (ninguém executa direto, nem `service_role`);
- wrappers públicos exigem `p_server_key`, conferido por hash SHA-256 em `app.server_keys` (tabela sem acesso de nenhum papel);
- **continua** exigindo a sessão do usuário (`auth.uid()`, papel no workspace, RLS) — a chave só prova a origem;
- **não usa service_role**; `transcribe_finish` passa a usar `auth.uid()` como dono do job (antes recebia `p_user` do servidor).

Código: `apps/web/lib/ai/server-key.ts` (`AI_SERVER_KEY`, 32–200 caracteres). Transição: sem a env, a IA usa a assinatura antiga (banco sem 44); depois da 44, sem a env a IA **falha fechada**.

Prova (mesmo teste, mesmo banco):
- **sem** a 44: 3 testes de abuso **falham** (abuso confirmado);
- **com** a 44: 5/5 **passam**.

Ciclo de rollback local testado: 44↓ → 43↓ → 43↑ → 44↑ OK; o rollback da 43 recusa rodar com a 44 aplicada.

## 3. Regressão completa (A2)

| Suíte | Resultado | Classe de falhas |
|---|---|---|
| typecheck (web) | PASS (0 erros) | — |
| ESLint (web) | PASS (0) | — |
| Domínio (vitest) | PASS 227/227 | — |
| Banco/RLS (`test-db.sh`) | PASS 305/305 (24 arquivos) | — |
| Rotas × banco real (transcrição) | PASS 16/16 (9 antigos + 7 novos) | — |
| Worker | PASS 163 + 5 ignorados | ignorados: preexistentes — `storage-new-keys.local.test.ts`, só roda com um Supabase local completo (LOCAL_SUPABASE_URL), ausente aqui |
| E2E web (Playwright, build de produção) | PASS 96 + 4 ignorados | ignorados: preexistentes — `billing.spec` roda só no projeto desktop (independe de viewport) |
| Render real (vídeo/MP4 com ffprobe, sem os 3 longos) | PASS 54/54 | — |
| Auth/sessão, conexão social, billing | cobertos nas suítes acima (rls, auth-rate, instagram, meta, zernio, billing-*) | — |

Nenhum teste foi relaxado. Testes existentes de IA/transcrição foram **adaptados à nova assinatura** (passam a enviar a chave); os de permissão ficaram **mais estritos** (agora verificam que `app.*` não é executável por ninguém e que outro membro com a chave não fecha job alheio).

Falha de execução (não do produto): a primeira tentativa do render não rodou porque um servidor de teste meu, de execução anterior, ocupava a porta 3210 — encerrado e reexecutado.

## 4. Próxima ação
1. Aprovar: aplicar a 44 em homolog + criar `AI_SERVER_KEY` (hash no banco, valor na Vercel) + deploy.
2. Rodar `ai-abuse` contra homolog com conta descartável (só verificação de recusa; nada de custo).
3. Beta 5 (ver `RC1_V4_1_BETA5.md`).
