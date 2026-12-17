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
