# F9.1: auditoria final e checklist de produção (14/12/2026)

**Nada deste documento foi executado em produção.** Produção (`mxeazufhstmdvpvhfjhw`): última leitura em 12/12, com 13 migrations (1–11, 15, 17). A releitura de 14/12 foi bloqueada pela política desta sessão e não foi tentada por outro caminho.
Homologação (`oejdfucnvrsusdbjkfmm`): 35 migrations (1–11, 15, 17, 19–40), lidas em 14/12 (a 40 aplicada no mesmo dia).

## 1. Auditoria: pendências separadas por tipo

### 1.1 Código (meu escopo)

| Item | Situação | Evidência |
|---|---|---|
| R1–R5, CSP, Preview isolado da produção | fechado (12/12) | `ZELLON_RELEASE_14_DEZ.md` §13 |
| R6 trava de migration | fechado: `lock_timeout = 10s` por migration | `scripts/release/apply-pending.sh` |
| R7 cookie `Secure` | fechado (`194b6d3`) | `scripts/cookie-secure.test.mjs` 4/4 |
| **Rollback das migrations 36–39 inexistente** (achado nesta auditoria) | **fechado** nesta entrega: `docs/rollback/2026121{3..6}0000{36..39}_down.sql` (e o da 40) | cadeia 1→40→19→40 com catálogo idêntico; descida com pg_cron remove o agendamento `zellon-ai-purge` (teste em transação desfeita) |
| `apply-pending.sh` com 22 pendentes | testado | histórico igual ao da produção (1–17) → 22/22 aplicadas; reexecução = 0; ref errado → saída 2 |
| Bloqueio indevido da IA por tokens/min | fechado no código (migration 39); **prova real pendente** (§4) | rodada 4 recalculada: carga de pico 4.077 → 1.884 |
| Concorrência, limites globais, 429, isolamento | coberto | banco 277/277 (novos: 12 reservas paralelas de 4 pessoas em 2 workspaces → exatamente 5; cota de A não afeta B); simulado 105/105 (6 turnos simultâneos → 2 atendidos e 4 com `Retry-After`, nenhum 5xx); IA 64/64 |
| P2 sem correção (decisão anterior: depois do lançamento) | aberto | S2: limite de exportação sem HMAC. S6: assinatura duplicada sem reembolso automático |

**Não há P0/P1 de código aberto.**

### 1.2 Configuração (painéis; não altero sem autorização)

| # | Item | Onde |
|---|---|---|
| B1 | Variáveis da Stripe de teste e `SUPABASE_SERVICE_ROLE_KEY` da homologação na Vercel `criaflow-demo` | Vercel |
| B2 / B3 | S1: apagar o webhook antigo da Stripe (leva o segredo de bypass) e revogar o bypass do projeto `reelsflow` | Stripe (teste), Vercel |
| B5 | Previews antigos do `reelsflow` ligados ao banco de produção | Vercel |
| S3 | Proteção contra senha vazada desligada. O linter da homologação (14/12) mostra "Leaked Password Protection Disabled" | Supabase → Auth |
| A7 | SMTP próprio, Site URL e Redirect URLs (produção e homologação) | Supabase → Auth |
| IA | `ai_settings` da produção ajustado à conta Groq da produção (§3.3) | SQL, durante a janela |

### 1.3 Exigem a sua decisão ou autorização

| # | Item | Por quê |
|---|---|---|
| A1–A4 | Ativar a Stripe, definir o catálogo, trocar a marca na Stripe e fechar os textos jurídicos | comercial e jurídico |
| A5 | Backup da produção com evidência "COMPROVADA" | só na sua máquina |
| A6 | Plano do Supabase da produção (Free: pausa por inatividade, ~94 req/s) | gera custo |
| **Groq** | Plano da conta (§2). No plano atual, a IA atende **~45 turnos por dia somando todos os clientes** | gera custo |
| B4 | Uma publicação real de teste na Zernio, ou aceite formal de lançar sem ela | publicação real |
| C1 | Secrets de produção (inclui `GROQ_API_KEY` própria da produção) | credenciais |
| C2 | Autorização escrita: migrations 19–40, Edge Functions (inclui `zernio-connect`), deploy e merge do PR #35 | produção |
| C3 | GO/NO-GO depois do teste de fumaça | decisão final |

## 2. Limite de 100 pedidos por dia da Groq: investigação

| Tipo | Conteúdo |
|---|---|
| **Fato** | Cabeçalho `x-ratelimit-limit-requests = 100` em todas as chamadas, com contador separado por modelo (rápido e inteligente) |
| **Fato** | A documentação da Groq (lida em 14/12) diz que esse cabeçalho "Always refers to Requests Per Day (RPD)". Para `openai/gpt-oss-20b` e `-120b`, a tabela lista **RPM 10, RPD 100, TPM 8K e TPD 200K**. Os limites "apply at the organization level" |
| **Fato** | O contador do modelo rápido voltou a **99** às 13:31, depois de ~50 pedidos entre 01:00 e 02:06. Entre 13:37 e 13:52 ganhou **+1** |
| **Inferência** | Reposição contínua de ~1 pedido a cada ~14 min (100/dia), não 1.000/dia (que daria ~+11 em 16 min) e não reinício a 00:00 UTC |
| **Não confirmado** | (a) se a tabela da página é do plano gratuito ou do Developer (a página não separa com clareza); (b) o TPD real (nenhum cabeçalho o informa); (c) o RPM real |
| Como confirmar | Você, logado: console.groq.com/settings/limits. Eu não tenho acesso a essa página |
| Efeito no produto | Cada turno do assistente usa de 1 a 3 pedidos. Com 100 por modelo por dia, a conta atende ~45 turnos por dia no total. Daí `global_daily_requests = 45` na homologação |
| Risco ainda aberto | **RPM 10 por modelo**: não há trava global por pedidos/minuto, só por tokens/minuto e 4 turnos/min por usuário. Com 3 ou mais pessoas ao mesmo tempo, a Groq pode responder 429. O app repete uma vez se a espera for ≤ 8 s; senão, mostra "tente em instantes". **Mitigado pela migration 40 (14/12)**: trava global de pedidos por minuto por modelo (`global_requests_per_minute = 8`, abaixo de 10), contando a estimativa dos turnos em andamento e o real dos encerrados. Acima do limite, o app responde 503 com `Retry-After` sem chamar a Groq. Coberto por 4 testes de banco e 2 do simulado; **prova com a Groq real pendente** |

## 3. Checklist de produção (ordem e critérios)

### 3.1 Pré-requisitos (todos obrigatórios antes da janela)
1. A5 backup com `.evidencia.txt` "restauração isolada COMPROVADA (banco + arquivos)".
2. Leitura (minha, só leitura e autorizada) de `supabase_migrations.schema_migrations` da produção: precisa ser exatamente 1–11, 15 e 17. Qualquer diferença **interrompe** a janela.
3. `DB_URL=… EXPECT_REF=mxeazufhstmdvpvhfjhw bash scripts/release/apply-pending.sh --dry-run` lista exatamente as 21 abaixo.
4. Nenhuma publicação agendada nos 60 min da janela, ou fila pausada (`queue_paused`).
5. C1 cadastrado (eu confiro só os nomes) e C2 por escrito.

### 3.2 Ordem das migrations (aplicadas pelo `apply-pending.sh`, uma transação cada, `lock_timeout` 10 s, parando no 1º erro)

| # | Arquivo | O que faz | Rollback (`docs/rollback/`) | Ao descer |
|---|---|---|---|---|
| 19 | `meta_deletion_count_fix` | contagem do callback de exclusão da Meta | **não reverter** (correção) | — |
| 20 | `analytics_exclude_simulated` | métricas ignoram contas simuladas | sim | nada se perde |
| 21 | `billing_catalog_quotas` | catálogo, entitlements e quotas | sim | **apaga tabelas de cobrança**: só sem venda real |
| 22 | `billing_stripe` | checkout e webhooks | sim | idem 21 |
| 23 | `billing_manage` | portal e gestão da assinatura | sim | idem 21 |
| 24 | `auth_rate_limits` | limite de tentativas de login | sim | app libera sem a função |
| 25 | `split_projects` | Tela Dividida | sim | apaga projetos Split |
| 26 | `content_metrics` | métricas de conteúdo | sim | apaga métricas coletadas |
| 27 | `studio_projects` | Studio | sim | apaga projetos Studio |
| 28 | `audio_media` | MP3/M4A na Biblioteca | sim | só sem áudios na Biblioteca |
| 29 | `zernio_oauth_reservations` | reserva OAuth de uso único | sim | — |
| 30 | `editorial_planning` | planejamento editorial | sim | antes, arquivar ou aprovar os planejados |
| 31 | `retry_reopens_campaign` | "Tentar novamente" reabre a campanha | sim | — |
| 32 | `visual_planner` | planejador visual | sim | — |
| 33 | `editor_plans_only` | editor só planeja | sim | — |
| 34 | `complete_campaign_atomic` | conclusão de campanha sem corrida | sim (seguro a qualquer momento) | — |
| 35 | `block_uncertain_retry` | bloqueia retentativa incerta | sim | — |
| 36 | `ai_usage` | cotas, orçamento e registro de uso da IA | sim (novo) | **apaga o histórico de uso da IA** |
| 37 | `ai_assistant_actions` | ações do assistente com confirmação e limpeza diária (pg_cron) | sim (novo) | apaga propostas e o uso da função `agent` |
| 38 | `ai_token_budget` | orçamento global de tokens e limites do provedor | sim (novo) | perde as colunas de estimativa e de limites |
| 39 | `ai_token_bucket` | tokens/min como balde | sim (novo) | volta à janela fixa |
| 40 | `ai_requests_per_minute` | pedidos/min por modelo | sim (novo) | perde a trava de pedidos/min |

Comprovado localmente: histórico igual ao da produção → 22/22 → reexecução 0; cadeia 1→40→19→40 com catálogo idêntico (856 = 856).
Na homologação, as 22 estão aplicadas; as 36–40 desde 13–14/12.

### 3.3 Depois das migrations, na mesma janela
1. Edge Functions: `worker-tick` e **`zernio-connect`** (nova).
2. Deploy do app (`reelsflow`, commit final, depois do merge autorizado).
3. IA: se for lançada, `GROQ_API_KEY` **da produção**. Ajustar `ai_settings` à conta de produção: `global_daily_requests` ≈ RPD do modelo rápido ÷ 2,2 (pedidos por turno medidos), `global_tokens_per_minute` ≈ 85% do TPM e `global_tokens_per_day` ≈ 90% do TPD. Na 1ª chamada, conferir `rl_limit_*` em `ai_requests`. Sem a chave, a IA fica desligada com aviso.
4. Fumaça (`PRODUCTION_CHECKLIST.md` §4.5) e monitoramento por 2 h.

### 3.4 Backup e rollback
- Backup: `BACKUP_RESTORE.md` (procedimento comprovado localmente). **Nunca restaurar sobre a produção.**
- Rollback: `ROLLBACK_PLAN.md`. Banco em ordem reversa, da 40 até a 20. App: *Promote* do deploy anterior. Worker: v7.

### 3.5 Critérios GO/NO-GO (todos SIM para GO)

| # | Critério | Hoje |
|---|---|---|
| 1 | Pré-requisitos 3.1 atendidos | NÃO (A5, C1, C2) |
| 2 | 22/22 migrations aplicadas sem erro e `apply-pending` reexecutado com 0 | não executado |
| 3 | Fumaça 100%: login, recuperação com e-mail real, cadastro, Biblioteca, Composer, Fila, webhook sem assinatura = 400, CSP, cookie `Secure`, worker < 2 min | não executado |
| 4 | Stripe ativa, catálogo e marca corretos, preços Live exibidos (sem compra) | NÃO (A1–A3) |
| 5 | Textos jurídicos sem marcadores | NÃO (A4) |
| 6 | Supabase da produção fora do Free, ou aceite formal do risco | NÃO (A6) |
| 7 | IA: chave própria, `ai_settings` ajustado e plano Groq compatível com o volume esperado, **ou IA desligada no lançamento** | NÃO (decisão) |
| 8 | Nenhum 5xx novo nas 2 h seguintes | — |

**NO-GO automático:** qualquer migration com erro, histórico da produção diferente de 1–17, backup sem "COMPROVADA" ou 5xx em login/Biblioteca/Fila.
