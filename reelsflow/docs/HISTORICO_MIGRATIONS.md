# Histórico de migrations: produção × repositório (reconciliação)

Status: **diagnóstico concluído, reparo NÃO executado** (altera `supabase_migrations.schema_migrations` da produção:
exige autorização). Nada foi alterado em produção; consultas somente leitura em 02/12/2026.

## Problema
A produção registra 13 migrations com versões geradas na hora da aplicação (`20261119205511`…), diferentes dos
nomes dos arquivos (`20261119000001`…). Com isso, `supabase db push` tentaria reaplicar tudo. **Nunca usar `db push`
enquanto o histórico não for reparado.**

## Diagnóstico pelo conteúdo
Comparação comando a comando (sem comentários e espaços), ferramenta `scripts/migration-history.mjs`, snapshot
`docs/migrations/producao-2026-12-02.json` (só hashes):

| Produção | Arquivo | Resultado |
|---|---|---|
| 20261119205511 foundation | 20261119000001 | equivalente |
| 20261119205621 media_library | 20261119000002 | equivalente |
| 20261119210151 scheduling | 20261119000003 | equivalente |
| 20261119231816 meta_integration | 20261119000004 | equivalente |
| 20261120144812 teams_limits_analytics | 20261119000005 | **mesmos 91 comandos, ordem diferente** (na produção a tabela `workspace_invitations` foi criada antes de `workspace_usage`); estado final igual |
| 20261120145533 production_adjustments | 20261120000006 | **difere só no fim**: produção `create extension if not exists pg_cron/pg_net`; repositório cria as mesmas extensões dentro de uma guarda `if exists (pg_available_extensions …)` para ambientes de teste sem elas; estado final igual |
| 20261120150946 worker_schedule | 20261120000007 | equivalente |
| 20261120155132 pg_net_schema | 20261120000008 | equivalente |
| 20261121012119 instagram_login | 20261120000009 | equivalente |
| 20261121012531 zernio_accounts | 20261121000010 | equivalente |
| 20261121024015 editorial_cards | 20261121000011 | equivalente |
| 20261123021715 reliability_alerts | 20261123000015 | equivalente |
| 20261125023702 overdue_draft_fixes | 20261125000017 | equivalente |

**Não aplicadas na produção:** 19 (`meta_deletion_count_fix`) e 20 (`analytics_exclude_simulated`) na `main`;
21–23 (cobrança) nos PRs #14–#16. Números 12, 13, 14, 16 e 18 existem só em branches antigas (não aplicar a 12).

Confirmação adicional (leitura): as funções que a migration 21 substitui têm o mesmo hash em produção e no
repositório, exceto `app.enforce_account_limits`, que difere só por uma linha de comentário.

## Reparo proposto (exige autorização)
Só metadados: nenhuma tabela, função ou dado muda. Com o Supabase CLI ligado ao projeto:
```
node scripts/migration-history.mjs docs/migrations/producao-<data>.json   # lista os comandos
supabase migration repair --status reverted <13 versões de produção>
supabase migration repair --status applied  <13 versões do repositório>
supabase migration list                                                  # conferir: local = remoto até 17
```
Antes: refazer o snapshot (consulta abaixo) e rodar a ferramenta; prosseguir só se o resultado for o desta tabela.
Depois: 19, 20, 21, 22, 23 podem ser aplicadas pelo fluxo normal, **uma por vez**, ainda sem `db push` em lote até a
primeira aplicação ser conferida. Rollback do reparo: os comandos inversos (`applied` ↔ `reverted`).

Alternativa sem reparo: continuar aplicando manualmente, uma migration por vez, e nunca usar o CLI de migrations.

## Consulta do snapshot (somente leitura)
```sql
with s as (select version, name, regexp_replace(array_to_string(statements, E'\n'), '--[^\n]*', '', 'g') t
             from supabase_migrations.schema_migrations),
c as (select version, name, ord, regexp_replace(regexp_replace(chunk, '\s+', '', 'g'), ';$', '') n
        from s, regexp_split_to_table(t, ';\s*\n') with ordinality as x(chunk, ord))
select json_agg(json_build_object('version', version, 'name', name, 'digest', md5(hs)) order by version)
  from (select version, name, string_agg(left(md5(n), 10), ',' order by ord) hs from c where n <> '' group by version, name) z;
```

## Trava de regressão
`scripts/migration-history.test.mjs` (roda em `pnpm test`): falha se alguém editar no repositório uma migration já
aplicada em produção (testado: uma linha acrescentada à 10 → falha).

## Atualização 12/12/2026 (fonte única da contagem)
Produção (leitura `list_migrations`): as mesmas 13 da tabela acima (1–11, 15, 17). **Pendentes: 19–35 = 17 migrations** (a 35 entrou em 12/12, sprint final).
Não existe migration 18 nesta linha do repositório. Rollback de cada uma em `docs/rollback/` e prova da cadeia em
`scripts/release/rollback-chain.sh` (ver `docs/ZELLON_RELEASE_14_DEZ.md` §11.4). Documentos anteriores que falam em
"18–34 (17)" estão errados; os que falam em "19–27" ou "19–33" eram retratos de datas anteriores.

## Atualização 14/12/2026 (IA)

| # | Arquivo | O que faz | Homologação |
|---|---|---|---|
| 36 | `20261213000036_ai_usage.sql` | Cotas, orçamento e registro de uso da IA (sem conteúdo) | aplicada |
| 37 | `20261214000037_ai_assistant_actions.sql` | Ações do assistente só com confirmação humana; limpeza diária `zellon-ai-purge` | aplicada |
| 38 | `20261215000038_ai_token_budget.sql` | Orçamento GLOBAL de tokens (min e 24 h) e registro dos limites do provedor; troca as assinaturas de `ai_begin`/`ai_finish` com parâmetros novos OPCIONAIS (versões antigas do app continuam funcionando) | aplicada em 14/12 |
| 39 | `20261216000039_ai_token_bucket.sql` | Tokens/min como balde que reabastece aos poucos (como a Groq); só reescreve `ai_begin`, mesma assinatura e permissões | aplicada em 14/12 |
| 40 | `20261217000040_ai_requests_per_minute.sql` | Pedidos por minuto por modelo (`global_requests_per_minute`, padrão 8; Groq: 10). Novas colunas `est_requests`/`requests`; `ai_begin` e `ai_finish` ganham parâmetro opcional (app antigo continua funcionando) | aplicada em 14/12 |
| 41 | `20261218000041_account_deletion_safety.sql` | Exclusão de conta segura: workspace com assinatura Stripe vigente não pode ser apagado (direto, por saída ou em cascata da conta); RPC `account_deletion_subscription_blockers()`; registro `app.account_deletions` sem dados pessoais (hash do id + contagens) | aplicada em 14/12 |
| 42 | `20261219000042_account_deletion_billing_rules.sql` | Exclusão × assinatura: `past_due`/`unpaid`/`incomplete` bloqueiam sempre; "em cancelamento" só libera se em dia e confirmado com a Stripe há ≤ 15 min (`subscription_unconfirmed`); RPC `account_deletion_paid_periods()`; `account_deletions.scheduled_cancellations` (id da assinatura + fim do período, sem dados pessoais) | aplicada em 15/12 |

Homologação: **37** = 1–11, 15, 17, 19–42 (42 aplicada em 15/12).
Produção: última leitura em 12/12 (13 migrations: 1–11, 15, 17); **não relida em 14/12**. Pendentes: **19–42 = 24**.
Rollback da 38: recriar `ai_begin(uuid,text,text,bigint)` e `ai_finish(... 9 parâmetros)` da migration 37/36 e remover
as colunas novas (`est_tokens`, `rl_*`, `global_tokens_per_*`); nenhuma outra tabela depende delas.
Rollback da 39: reaplicar o corpo de `ai_begin` da migration 38 (mesma assinatura; nada mais muda).
Rollback da 40: `docs/rollback/20261217000040_down.sql` (recria `ai_begin` da 39 e `ai_finish` da 38).
Rollback da 41: `docs/rollback/20261218000041_down.sql` (remove guarda, RPC e registro; perde só os hashes do registro).
Rollback da 42: `docs/rollback/20261219000042_down.sql` (volta às regras da 41; remove a RPC de períodos pagos e a coluna `scheduled_cancellations`). Testado localmente: aplicar → desfazer → reaplicar.

## Atualização 22/12/2026 (noite) — migration 52 aplicada na homologação — fonte atual
- **52 `markets_beta`** aplicada **uma vez** na homologação (`apply_migration`, autorizada em 22/12). Registros: 47 → **48**.
  Produção intocada (13).
- Backup prévio no schema `backup_m52` da homologação (sem acesso público): subscriptions (12), billing_prices (0),
  billing_plan_versions (6), definições das 5 funções alteradas e o índice substituído.
- Reversão executável e testável: [`docs/rollback/m52_homologacao.sql`](rollback/m52_homologacao.sql) (uma transação;
  restaura funções/índice do backup, remove objetos da beta e o registro `markets_beta`). Só com autorização.
- Conferência pós-aplicação: contagens de usuários (15), workspaces (12), mídias (112), assinaturas (12), studio (62),
  split (19), campanhas (58) **idênticas**; 0 tabelas sem RLS; cotas continuam desligadas; advisor: só o INFO esperado
  (`beta_invites` com RLS e sem política).
- **53 `egress_controls`**: só no repositório e no Supabase local. **Não aplicar na homologação sem nova autorização.**

## Atualização 21/12/2026 (consistência homologação × repositório)
Leitura somente (`list_migrations` e `supabase_migrations.schema_migrations`); nada foi aplicado nem alterado no remoto.

**Contagens**
| Onde | Registros | Conteúdo |
|---|---|---|
| Repositório | 46 arquivos | numeração 1–51 **sem** 12, 13, 14, 16 e 18 (nunca existiram nesta linha) |
| Homologação (`oejdfucnvrsusdbjkfmm`) | 46 registros | 1–11, 15, 17, 19–45, 47–51 (= 45) **+** `media_imports_report_bytes_fix`; **falta a 46** |
| Produção (`mxeazufhstmdvpvhfjhw`) | 13 registros | 1–11, 15, 17 (relido em 21/12). Pendentes: 19–51 = **32** |

As duas contagens "46" são coincidência: repositório e homologação não têm o mesmo conjunto. Os registros remotos usam a
data/hora da aplicação como versão (ex.: `20261216230403`), não o número do arquivo (`20261225000048`): por isso
`supabase db push` tentaria reaplicar tudo. **Continua proibido usar `db push`** neste projeto.

**`media_imports_report_bytes_fix` (homologação, versão `20261216230403`)**
- Uma única instrução: `create or replace function public.report_media_import(...)`.
- Corpo da função **idêntico** ao que está hoje em `20261225000048_media_imports.sql` (md5 do corpo sem espaços
  `1f085b29…` nos três: registro da correção, função viva em `pg_proc` e arquivo do repositório; 1 única sobrecarga).
- Conclusão: a correção foi aplicada na homologação depois da 48 e **incorporada ao próprio arquivo 48** no repositório.
  Banco limpo a partir do repositório chega ao mesmo estado. **Não há divergência efetiva; nenhuma migration corretiva é
  necessária.** Não registrar a correção como arquivo novo (duplicaria a função sem efeito).

**Conferência das demais (34–51, as que guardam o SQL no histórico remoto)**: md5 do SQL sem comentários e sem espaços,
remoto × arquivo: 34–45 e 47–51 **idênticos** (a 48 após remover a função corrigida dos dois lados). As 1–33 não têm SQL
guardado no histórico remoto; foram reconciliadas pelo conteúdo nas atualizações anteriores.

**Migration 46 (`plan_ai_quotas`) — pendente na homologação, segura para aplicação fora de ordem**
- Nenhum objeto dela existe na homologação (coluna `ai_settings.enforce_plan_quotas`, funções `app.plan_quotas_on`,
  `app.ai_request_plan_quota`, `app.transcribe_job_plan_quota` e os 2 gatilhos: ausentes).
- 47–51 não dependem de nenhum objeto da 46 (busca no repositório). A 46 depende só de 5, 21 e 43 (`app.limit_error`,
  `quota_reserve/commit/release`, `transcribe_jobs.billed_seconds`), todas já aplicadas.
- Efeito ao aplicar: **nenhuma mudança de comportamento** (`enforce_plan_quotas = false` por padrão; não altera planos nem preços).
- Não é idempotente (`add column` e `create trigger` sem `if not exists`); reaplicar falha **inteira** dentro da transação,
  sem estado parcial (testado). Aplicar uma única vez, pela ferramenta de migration (nova versão com timestamp), nunca por `db push`.
- Rollback: `docs/rollback/20261223000046_down.sql` (testado: desfaz → reaplica sobre 47–51).

**Validação local (21/12, banco descartável, `scripts/test-db.sh`)**
| Cenário | Banco (RLS e regras) | Rotas (provedores simulados) | Worker |
|---|---|---|---|
| Ordem do repositório (1…51) | 342/342 | 43/43 | 163 ok, 5 pulados |
| Ordem da homologação (… 51 e **46 por último**) | 342/342 | 43/43 | 163 ok, 5 pulados |
| Stack Supabase local: down da 46 → reaplicar após 51 → reaplicar de novo | ok | — | 2ª aplicação recusada sem efeito parcial |

**22/12/2026 — 46 APLICADA na homologação** (autorizada; versão remota `20261222031834`, uma única vez).
- Pré-condições conferidas: projeto `oejdfucnvrsusdbjkfmm` é o usado pela Vercel `criaflow-demo` (produção usa
  `mxeazufhstmdvpvhfjhw`); 46 ausente; dependências presentes; nenhum objeto prévio.
- Backup: a 46 é aditiva e não altera dados; cópia da única linha afetada (`ai_settings`, id 1) e contagens guardadas fora
  do repositório. Dump completo não disponível (sem senha do banco). Rollback: `docs/rollback/20261223000046_down.sql`.
- Depois: 47 registros; SQL aplicado idêntico ao arquivo (md5 sem comentários/espaços `8753f131…` nos dois);
  `enforce_plan_quotas = false`, `app.plan_quotas_on() = false` (cotas comerciais desligadas); 2 gatilhos ativos; funções
  sem EXECUTE para `authenticated`; dados preservados (15 usuários, 12 workspaces, 102 mídias, 78 pedidos de IA,
  5 transcrições — iguais a antes); 70 políticas RLS e 0 tabelas públicas sem RLS (iguais a antes); advisor de segurança
  sem achado novo.

Homologação agora: **47** = 1–11, 15, 17, 19–51 + `media_imports_report_bytes_fix`. Produção: 13 (inalterada).

**23/12/2026 — 53 (`egress_controls`) APLICADA na homologação** (autorizada; uma única vez; 48 → 49 registros). Antes:
esquema `backup_m53` (funções, grants, versões de plano, `infra_settings`, restrição do livro-razão), sem acesso para
`public/anon/authenticated`. Reversão: `docs/rollback/m53_homologacao.sql` (testada em PG efêmero: 52 → 53 → reversão →
reaplicação, definições idênticas). Deploy: `dpl_H8VedGTyGzyzfc45ramqL6pK8wg5`, depois `dpl_Fbc7Lwz8q4fGMvfYxFYmqLCqEP6Z`.

**54 (`egress_grants`) — pronta, só local.** Aplicar **depois** do app `dpl_Fbc7…` (já publicado). Reversão:
`docs/rollback/m54_homologacao.sql` (testada). Aguarda autorização.


**55 (`billing_asaas`) — pronta, só local (24/12/2026).** Asaas como provedor do mercado `br`; Stripe desligada para novas
contratações brasileiras; histórico `billing_payments`; sem semear preços. Aplicar **depois da 54** e com o app novo.
Reversão: `docs/rollback/m55_homologacao.sql` (testada: 54 → 55 → reversão, esquema idêntico). Preços Sandbox à parte:
`scripts/billing/asaas_sandbox_prices.sql`. Aguarda autorização.


**26/12/2026 — 54 (`egress_grants`) e 55 (`billing_asaas`) APLICADAS na homologação** (autorizadas; nesta ordem; 49 → 51).
Antes: esquema `backup_m5455` (cópias de billing_prices/markets/subscriptions/checkout_sessions/plan_versions, definições
de 197 funções e 81 políticas, contagem de 67 tabelas), sem acesso para public/anon/authenticated. Reversão encadeada
55 → 54 → reaplicação testada no banco local (`pg_dump -s` idêntico, 13.791 linhas). Depois: preços Sandbox do Asaas
(`scripts/billing/asaas_sandbox_prices.sql`). Produção: inalterada.


**26/12/2026 — 56 (`storage_r2`) escrita e testada SÓ no banco local** (ida e volta com `pg_dump -s` idêntico;
reversão `docs/rollback/m56_homologacao.sql`). **Não aplicada** na homologação nem em produção (sem autorização).
Homologação: roteiro de dados do Pro V3 30 GB aplicado (cria `app.pro_v3_test_backup`; sem migration).

**26/12/2026 — 56 (`storage_r2`) APLICADA na homologação `criaflow-demo`** (autorização do usuário; 52 migrations).
Backup específico no esquema `backup_m56` (workspaces, media_assets, infra_settings, 211 funções, 83 políticas, contagem
de 70 tabelas, lista de migrations). Validação: 0 tabelas com contagem alterada, 0 linhas de workspaces/mídias
alteradas, políticas idênticas (83, 0 diferenças), todas as tabelas públicas com RLS, funções novas fechadas para
anon/authenticated (exceto `storage_put_target`, que devolve nulo para quem não é editor). Rollback ensaiado NA
homologação dentro de transação abortada: remove tudo da 56 e as três funções voltam idênticas ao backup.
Produção: intocada.

**26/12/2026 — 57 (`rate_limit_privileges`) escrita e testada SÓ localmente**: limite global e persistente da rota
de envio (`storage_rate_check`, por `auth.uid()`) e privilégios padrão de funções novas fechados. Ida e volta no
Supabase local com `pg_dump -s` idêntico; reversão `docs/rollback/m57_homologacao.sql`. **Não aplicada** na
homologação (aguarda autorização) nem em produção.

**26/12/2026 — 57 (`rate_limit_privileges`) APLICADA na homologação `criaflow-demo`** (autorização do usuário; 53 migrations).
Backup `backup_m57` (permissões de 218 funções, privilégios padrão, `auth_rate_limits`, contagem de 74 tabelas).
Rollback ensaiado na homologação em transação abortada: privilégios padrão e permissões das 218 funções idênticos
ao backup. Pós-aplicação: 0 tabelas alteradas, 0 permissões de funções existentes alteradas, 0 funções removidas,
83 políticas. Produção: intocada.

**26/12/2026 — 58 (`storage_rate_tighten`) APLICADA na homologação** (54 migrations). Limite da rota de envio 120/min e
1.500/h por usuário (antes 600/6.000). Backup `backup_m58` (definição e permissões). Rollback (`docs/rollback/m58_homologacao.sql`)
ensaiado local (ida e volta idênticas) e na homologação em transação abortada (definição e permissões iguais ao backup).

**26/12/2026 — 59 (`monthly_ai_caps`) APLICADA na homologação** (55 migrations). Teto mensal global configurável de IA
(US$) e transcrição (s) nos wrappers `ai_begin`/`transcribe_begin`; nulo = desligado. Backup `backup_m59`; rollback
(`docs/rollback/m59_homologacao.sql`) ensaiado local (ida e volta idênticas) e na homologação (funções e permissões iguais).
Valores: `scripts/billing/quotas_homolog.sql` (US$ 5/mês, 600 s/mês, cotas por plano ligadas; sem aumento de orçamento).

**26/12/2026 — dados (sem migration): oferta anual BR suspensa na homologação.** `billing_prices.active=false` nas 2
linhas anuais BR de teste (Asaas e Stripe); log `app.annual_offer_log`; backup `backup_anual.billing_prices`. Ida e
volta testada local (suspender → reativar restaura exatamente as mesmas linhas).

**27/12/2026 — 60 (`transcribe_auto_language`) APLICADA na homologação** (56 migrations). Idioma falado "auto"
(detecção pelo provedor) nas checagens de `transcribe_jobs`/`studio_transcripts`; coluna `studio_transcripts.detected_language`;
função `transcribe_set_detected_language` (chave do servidor, só o job do próprio usuário, só uma vez). Backup `backup_m60`;
rollback (`docs/rollback/m60_homologacao.sql`) ensaiado local (ida/volta/ida, esquema idêntico) e na homologação em
transação abortada (função, checagens e permissões iguais; 5 transcrições preservadas). Funções idênticas local × homologação (md5).

**27/12/2026 — 61 (`ops_health_checks`) APLICADA na homologação** (57 migrations). Só acrescenta: função
`app.ops_health_check()` (security definer, sem acesso de anon/authenticated) e agendamento `zellon-ops-health` (*/15 min)
que abre/resolve alertas deduplicados em `public.ops_alerts`. Nenhum dado alterado, por isso sem backup de tabela.
Rollback (`docs/rollback/m61_homologacao.sql`: remove agendamento e função; alertas gravados ficam) ensaiado local
(ida/volta/ida) e na homologação em transação abortada (função e agendamento removidos, os 4 agendamentos anteriores intactos).
Testes `supabase/tests/src/ops-health.test.ts` (4).
