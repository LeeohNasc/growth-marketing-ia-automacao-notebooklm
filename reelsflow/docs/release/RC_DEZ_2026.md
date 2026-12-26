# Release Candidate — dezembro/2026 (Brazil first)

Status: **preparado, não executado**. Sem merge na `main` e sem publicação em produção. Toda etapa de produção exige
autorização explícita e separada. Data-limite: 31/12/2026.

## 1. Branch e consolidação
- Branch do RC: `claude/zellon-estabilizacao` (PR #41, rascunho). Contém **toda a `main`**: 0 commits atrás, 265 à frente
  (verificado em 23/12).
- CI `reelsflow-ci` (`verify`: typecheck, lint, testes unitários, `test:db`, teste Deno do `zernio-connect`, build): **verde**
  no último commit enviado (`2ec5950`).
- Branches remotas com commits fora do RC (por patch-id, `git cherry`). Não foram auditadas item a item; várias têm a
  funcionalidade reimplementada no RC (ex.: Tela Dividida, analytics). **Ação: revisar o diff de cada uma antes do merge.
  Nenhuma branch será apagada.**

| Branch | Commits não integrados | Último | Leitura provável (a confirmar) |
|---|---|---|---|
| claude/reelsflow-split-screen | 11 | 23/11 | superada pela Tela Dividida atual |
| claude/reelsflow-analytics | 9 | 22/11 | superada |
| claude/reelsflow-saas-platform-14055d | 8 | 01/12 | docs de privacidade; conferir |
| claude/criaflow-gate-b0 | 7 | 03/12 | docs de gates |
| dot/criaflow-backup-validacao | 5 | 03/12 | **conferir**: correção de restauração de backup |
| claude/criaflow-integracao-rc | 4 | 02/12 | merges intermediários |
| claude/reelsflow-fase1-estrutural, -zernio-desconexao | 3 cada | 01–02/12 | conferir |
| claude/brave-franklin-l61kxr, funny-cori-6k5dld | 1 cada | 15–16/12 | testes do harness do Card Editorial; conferir |
| claude/reelsflow-rls-perf, -registro-previas, -rollback-worker-tick-v7 | 1 cada | 23/11–02/12 | conferir |

## 2. Regressões finais (23/12, nesta branch)
| Suíte | Resultado |
|---|---|
| Banco (PG16 efêmero, migrations 1–54) | **364/364** |
| Rotas | **43/43** |
| Worker | **167 + 9 ignorados** (4 de integração S3 só rodam com `S3_IT_*`) |
| Conectores (Meta/Zernio) | **79/79** |
| S3 contra servidor real (local) | **4/4** |
| E2E local com mig 54 | fluxos completos + edição em massa + exportação + mensagem de limite: ok (Auto Clips só na homologação) |
| E2E homologação (`beta-fluxos.cjs`) | **10/10** |

## 3. Plano de atualização da produção (para quando autorizado)
Produção: 13 migrations registradas com versões diferentes do repositório (ver `HISTORICO_MIGRATIONS.md`); o repositório
tem 54. A diferença é grande e deve ir em **lotes**, nunca em um único `db push`.

0. Janela de manutenção comunicada; congelar deploys; Stripe **live continua desligado** (`BILLING_ALLOW_LIVE` ausente).
1. **Backup completo** (seção 4) e teste de restauração em projeto descartável **antes** do primeiro lote.
2. Reparar o histórico (`supabase migration repair`, conforme `HISTORICO_MIGRATIONS.md`), autorizado à parte.
3. Lotes, cada um com validação (contagens, RLS sem tabela pública aberta, advisors) e ponto de parada:
   - L1: 14–21 · L2: 22–33 · L3: 34–44 · L4: 45–51 · L5: 52–53 · L6: 54 (**só depois** do app desta versão no ar).
4. Edge Functions (`worker-tick` etc.) na versão do RC; guardar a versão anterior em `docs/rollback/`.
5. App Vercel de produção: novo deploy com promoção manual; manter o anterior para rollback instantâneo.
6. Pós-deploy: smoke (`/`, `/login`, `/signup`, `/privacy`, Landing V5), login, Biblioteca, prévia, exportação, calendário.
7. Cotas comerciais **desligadas** (`enforce_plan_quotas = false`) até os testes de segurança; preços novos (pro v3) continuam
   rascunho até a decisão comercial.

## 4. Backup completo
Procedimento existente e testado: `docs/release/BACKUP_RESTORE.md` (local e GitHub Actions → B2, workflow
`reelsflow-backup`). Para o RC, exigir no mesmo dia: dump do banco (schema + dados + `auth`), inventário do Storage com
sha256 (`media_assets.sha256`), cópia dos segredos **apenas** no cofre (nunca em artefato), registro de versão do app e das
Edge Functions. Critério: restauração verificada em projeto descartável com contagens iguais.

## 5. Rollback
- App: promover o deploy anterior (segundos). Edge Functions: reimplantar a cópia de `docs/rollback/worker-tick-*`.
- Banco: scripts `docs/rollback/<migration>_down.sql` (15–51) e `m52/m53/m54_homologacao.sql`. **Atenção:** m52 e m53
  restauram definições a partir de um esquema de backup (`backup_m52`/`backup_m53`) criado antes da aplicação; na produção é
  obrigatório criar o esquema equivalente antes de cada lote. Rollback de dados = restauração do backup em projeto separado
  e cópia seletiva (nunca restaurar por cima da produção). Detalhes: `ROLLBACK_PLAN.md`.

## 6. GO / NO-GO
| # | Critério | Estado em 23/12 |
|---|---|---|
| 1 | CI verde no commit candidato | ✅ (repetir no commit final) |
| 2 | Regressões da seção 2 verdes | ✅ |
| 3 | Mig 53 validada na homologação | ✅ |
| 4 | Mig 54 validada na homologação | ⏳ aguarda autorização |
| 5 | Stripe ponta a ponta na homologação com checkout hospedado | ⏳ falta `STRIPE_SECRET_KEY` + 1 teste manual |
| 6 | Backup completo + restauração verificada no dia | ⏳ |
| 7 | Histórico de migrations da produção reparado | ⏳ autorização |
| 8 | Capacidade de armazenamento para 50 GB/assinante (R2 ou plano pago) | ⛔ decisão de contratação |
| 9 | Termos/privacidade revisados para cobrança | ⏳ jurídico |
| 10 | Meta direta aprovada (App Review/verificação) | ⏳ não bloqueia: Zernio segue |
| 11 | Landing V5 e funcionalidades existentes preservadas | ✅ homologação 200 + E2E |
**Decisão hoje: NO-GO para produção** (itens 5–9 abertos). GO para continuar a beta fechada na homologação.

## 7. Operação (resumo)
- Monitorar: `public.client_errors`, `public.feedback`, `publication_jobs` em `uncertain`/`failed_*`, consumo
  (`workspace_entitlements`, `workspace_egress`), custo de IA/transcrição, advisors do Supabase.
- Beta: convites e métricas em `BETA_BRASIL.md`; Stripe em `STRIPE_HOMOLOGACAO.md`; armazenamento/egress em
  `ARMAZENAMENTO_EGRESS.md`; Meta em `META_DIRETA.md`; custos em `COST_MODEL.md`.
- Incidente de cobrança: desligar o webhook no painel Stripe de teste, reconciliar com `BILLING_RECONCILE_TOKEN`.
- Incidente de tráfego: `app.infra_settings.egress_month_bytes_global` (teto global) e `egress_urls_per_minute`.
