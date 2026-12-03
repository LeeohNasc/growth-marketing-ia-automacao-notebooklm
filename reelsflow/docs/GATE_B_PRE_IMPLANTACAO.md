# Gate B0 — Pré-implantação do banco (somente leitura em produção)

Data: 03/12/2026 · `main` = `741d419` · Projeto Supabase `mxeazufhstmdvpvhfjhw` ("reelsflow-dev", sa-east-1,
Postgres 17.12, organização no plano **free**). Nenhuma escrita, migration, reparo ou configuração foi feita em produção.

## Classificação: **BLOQUEADO** — único bloqueio: **não existe backup restaurável**
Todo o resto está pronto: schema de produção comprovadamente idêntico ao do repositório, migrations testadas contra o
código do worker em produção, aplicação transacional comprovada, deadlock encontrado e mitigado (preâmbulo de locks; 15/15 sem erro sob carga, sem garantia absoluta), rollbacks por migration.
Com o backup feito e restaurado em ambiente isolado (§3), a classificação passa a **PRONTO PARA AUTORIZAÇÃO**.

## 1. Diagnóstico inicial (produção, leitura)
| Item | Estado |
|---|---|
| Migrations registradas | 13 (até `overdue_draft_fixes`); **19–24 não aplicadas** (sem `billing_plans`, `usage_ledger`, `auth_rate_limits`) |
| Edge Functions | `worker-tick` v7 · `delete-account` v3 · `meta-data-deletion` v2 |
| Cron | `reelsflow-worker-tick` (* * * * *), `reelsflow-worker-watchdog` (*/5), `reelsflow-cron-history-cleanup` (diário) — ativos |
| Publicações | 2 jobs, ambos `published`; **nenhum agendado**, nenhum com lease |
| Assinaturas | 2, ambas `starter`/`active`, `limits = {}`, sem `provider_ref` |
| Consumo (`usage_records`) | 2 linhas (uploads, storage_bytes) |
| Contas sociais | 2: 1 simulada (`mock`), 1 Instagram via Zernio — ambas ativas |
| Volume | `publication_jobs` 2 linhas (168 kB), `media_assets` 23 (224 kB), `subscriptions` 2, `audit_logs` 17 |
| Atividade | 8 conexões, 1 ativa, nenhuma transação longa |

## 2. Evidências verificadas
### 2.1 Schema de produção = repositório (migrations 1–17), objeto a objeto
`scripts/rc/inventario-schema.sql` rodado igual na produção e num Postgres isolado com as migrations 1–17:
| Categoria | Qtde | Produção = repositório |
|---|---|---|
| colunas | 361 | ✅ |
| constraints | 197 | ✅ |
| enums | 6 | ✅ |
| funções (corpo + permissões) | 75 | ✅ (após normalizar comentários) |
| grants de tabela / coluna | 262 / 446 | ✅ / ✅ |
| índices | 86 | ✅ (após normalizar `extensions.`) |
| policies RLS | 54 | ✅ |
| tabelas com RLS | 32 | ✅ |
| triggers | 32 | ✅ |
Diferenças cosméticas encontradas e explicadas: 6 funções foram aplicadas em produção **sem os comentários `--`**
(`audit_member_change`, `guard_last_owner`, `cancel_media_upload`, `complete_media_upload`, `publication_analytics`,
`enforce_account_limits`) — corpo idêntico; o índice `media_name_trgm_idx` é exibido com `extensions.gin_trgm_ops` no
banco local (diferença de `search_path`, mesmo operador).

### 2.2 Compatibilidade com o que roda hoje
- **Worker v7** (código do commit `6e9e364`, importado pela função em produção): suíte de integração do worker dessa
  versão rodada contra o banco com 1–24 → **126 passed, 5 skipped** (publicação, retentativa, reconciliação, lease,
  exclusão de conta, Storage).
- Testes de banco da mesma versão contra 1–24: 127/128; a falha é **esperada**: o teste antigo de analytics contava
  contas simuladas, e a migration 20 (aprovada no PR #9) passa a excluí-las (o teste atual da `main` cobre isso).
- **Web em produção** (deploy de 01/12): lê `subscriptions.plan`, `status` e `limits` — colunas que a migration 22
  mantém liberadas (testado como `authenticated`); os IDs da Stripe ficam negados.

### 2.3 Simulação (Postgres 16 isolado, dados sintéticos — não é prova definitiva para produção)
| Teste | Resultado |
|---|---|
| Aplicação 19→24 (`scripts/rc-migrations-sim.sh`) | 40–154 ms cada; integridade (contagens, md5 de dados, limites efetivos, RLS) idêntica antes/depois |
| Rollback 24→20 e reaplicação | sem diferença |
| Falha injetada no fim da 21, transação única (`scripts/rc/gate-b-robustez.sh`) | nada da 21 permanece (inventário idêntico) |
| 21–24 com carga concorrente (2.000 transições de job + 300 uploads) **sem** preâmbulo de locks | **1 deadlock** (upload × CREATE TRIGGER/ALTER `subscriptions`) em 2 execuções |
| Idem **com** `scripts/rc/aplicar-migration.sh` (locks na ordem dos escritores) | **5/5 execuções sem erro**, 21 em 142–153 ms |
| Script com `--registrar` | 19–24 aplicadas e registradas; reaplicação recusada; inventário final = `docs/migrations/inventario-esperado-pos-19-24.txt` |
| Rollback da 19 (novo `docs/rollback/20261201000019_down.sql`) | função volta ao hash **idêntico ao da produção** (`f3cccd5e…`, conferido na produção) |
Limitação: produção é Postgres 17.12; a simulação usou 16 (único disponível no ambiente). As migrations não usam
recursos específicos de versão.

## 3. Backup — **BLOQUEIO**
- **Fato (documentação oficial do Supabase, "Database Backups"):** backups diários automáticos são para projetos Pro,
  Team e Enterprise; para o plano free a recomendação é exportar com `supabase db dump` e guardar fora.
- **Fato:** a organização do projeto está no plano `free`. Nenhum backup da plataforma pode ser considerado disponível.
- Backups do banco **não incluem os arquivos do Storage** (só metadados); as migrations 19–24 não tocam no Storage.
- Não foi possível fazer o dump nesta sessão: exige a senha do banco (não há e não deve haver credencial aqui) e
  copiaria dados pessoais reais para este ambiente.

**Para desbloquear:** procedimento Windows pronto e ensaiado em `docs/GATES_B_A_G.md` §1
(`scripts/backup/1-backup-producao.ps1` → `2-restaurar-e-validar.ps1` → você me envia `validacao.txt`, só hashes).
Achado do ensaio: o dump oficial **não** preserva grants de `anon`/`authenticated` nem policies de `storage.objects`;
por isso o backup inclui `acl.sql` (`scripts/backup/exportar-acl.sql`). Com ele, a restauração isolada ficou idêntica à
origem: schema 10/10 e dados em 48 tabelas (incl. `auth.users` e histórico de migrations).
Inventário v2 da produção (leitura): `docs/migrations/inventario-producao-2026-12-03.txt` = repositório 1–17 (10/10).
Alternativa paga (não autorizada): plano Pro.

## 4. Decisão sobre o reparo do histórico: **não reparar no Gate B**
| Divergência | Causa | Impacto | Risco | Evidência | Alternativa sem reparo |
|---|---|---|---|---|---|
| Versões das 13 migrations ≠ nomes dos arquivos | aplicadas por ferramenta que grava o timestamp da aplicação | só o CLI (`db push`, `migration list`) se confunde | `db push` reaplicaria tudo | `docs/HISTORICO_MIGRATIONS.md` | não usar o CLI de migrations; aplicar pelo script |
| 6 funções sem comentários | aplicação removeu comentários | nenhum (corpo idêntico) | nenhum | §2.1 | nenhuma ação |
| Migration 5 com ordem de comandos diferente; 6 com guarda de extensões | arquivo do repo ajustado para testes | nenhum (mesmo estado final) | nenhum | `HISTORICO_MIGRATIONS.md` | nenhuma ação |
**Fundamento:** o reparo é só metadado e só é necessário para usar o CLI do Supabase, que não será usado. Aplicar com
`scripts/rc/aplicar-migration.sh --registrar` grava 19–24 com a versão do repositório, deixando o histórico novo
coerente sem mexer nas 13 antigas. O reparo pode ser feito depois, isolado, se o CLI passar a ser usado.

## 5. Matriz de riscos por migration
| Mig. | Objetos | Dados afetados | Locks (duração esperada) | Impacto no worker v7 | Risco | Recuperação |
|---|---|---|---|---|---|---|
| 19 | substitui `meta_data_deletion(text)` | nenhum | só catálogo | nenhum (função usada pelo callback da Meta) | baixo; **sem rollback próprio até agora** → criado e testado (`20261201000019_down.sql`) | rollback restaura hash da produção |
| 20 | substitui `publication_analytics` | nenhum | só catálogo | nenhum | baixo; analytics passa a excluir contas simuladas (1 em produção) | `…20_down.sql` |
| 21 | 4 tabelas novas, FK em `subscriptions.plan`, coluna `plan_version_id`, 10 gatilhos (4 em tabelas usadas pelo worker/app), funções de limite | backfill no `usage_ledger` (0 linhas hoje: nenhum job agendado) | ACCESS EXCLUSIVE em `subscriptions`; SHARE ROW EXCLUSIVE em `media_assets`, `social_accounts`, `workspace_invitations`, `publication_jobs` (~0,1–0,2 s) | gatilhos de quota em cada transição (+~0,05 ms medidos); sem limite mensal ativo nada é bloqueado | **médio**: deadlock com escrita concorrente se aplicada sem o preâmbulo (comprovado) | transação única + `lock_timeout` 5 s; `…21_down.sql` (recusa se houver planos novos em uso) |
| 22 | colunas Stripe em `subscriptions`, 2 tabelas, funções de cobrança, grants por coluna | nenhum | ACCESS EXCLUSIVE em `subscriptions` (~0,1 s) | nenhum | baixo; web antigo continua lendo `plan/status/limits` | `…22_down.sql` (recusa se houver assinatura Stripe) |
| 23 | 1 função | nenhum | só catálogo | nenhum | baixo | `…23_down.sql` |
| 24 | 1 tabela, 2 funções | nenhum | nenhum em tabela existente | nenhum | baixo; o web atual não chama a função | `…24_down.sql` |

## 6. Estratégia de recuperação
1. Falha durante uma migration → transação única: nada aplicado; repetir após entender o erro.
2. `lock_timeout` estourado → nada aplicado; repetir (o worker roda a cada minuto, a janela livre é curta e frequente).
3. Problema depois de aplicada → rollback da própria migration, em ordem inversa (24 → 19), cada um em transação única.
4. Dano em dados (não esperado: nenhuma migration altera dados existentes além do backfill) → restaurar o backup de §3.
5. Worker com erro após a 21 → reverter 21 (`…21_down.sql`); o worker v7 funciona com e sem ela (testado).

## 7. Ordem de implantação recomendada (quando autorizada)
Janela curta; você ou eu com acesso autorizado; um passo por vez, conferindo antes de seguir.
0. Backup feito **e restaurado** (§3). Rodar `scripts/rc/diagnostico-producao.sql` e o inventário → guardar "antes".
1. `scripts\backup\3-aplicar-migration.ps1 -Numero 19 -Backup <pasta APROVADA>` (Windows, via Docker; ensaiado contra banco local = produção) → conferir hash da função.
2. Idem 20 → conferir analytics.
3. Idem **21** (preâmbulo de locks automático) → inventário, `usage_ledger`, heartbeat do worker no minuto seguinte.
4. Idem 22 → web atual: tela de assinatura abre.
5. Idem 23.
6. Idem 24.
7. Inventário final = `docs/migrations/inventario-esperado-pos-19-24.txt`; diagnóstico = "antes" (contagens, planos,
   limites efetivos, RLS), cron 100%, `tick failed` = 0 por 1 h.
Alternativa sem senha do banco nesta sessão: aplicar pelo MCP do Supabase (`apply_migration`), como as 13 anteriores;
**não foi possível verificar** se ele é transacional e permite o preâmbulo de locks — se usado, aplicar a 19 primeiro
(um único comando) e conferir o registro e o hash antes de seguir.

## 8. Critérios objetivos de interrupção
Interromper e não seguir para a próxima migration se qualquer um ocorrer:
- erro ou `lock_timeout` 3 vezes seguidas na mesma migration;
- inventário após a migration diferente do esperado para aquele passo;
- `tabelas_public_sem_rls` ≠ `-`, ou contagens/`subscriptions_por_plano`/limites efetivos diferentes do "antes";
- heartbeat do worker parado > 3 min, `tick failed` > 0, ou cron com falha;
- qualquer erro 5xx novo no site ou nas funções;
- backup não restaurado com sucesso (impede começar).

## 9. Autorizações necessárias
1. **Backup**: fazer o dump (você) ou autorizar um meio; confirmar a restauração isolada.
2. **Gate B — aplicação**: autorizar 19 → 24 em produção pelo método da §7 (indicar quem executa: você com o script,
   ou eu via MCP `apply_migration`, sabendo da limitação descrita).
3. **Registro do histórico** com `--registrar` (metadado em `supabase_migrations.schema_migrations`) — sim/não.
4. Reparo das 13 versões antigas: **não recomendado agora**.
Nenhuma autorização do Gate B se estende aos Gates C–G.
