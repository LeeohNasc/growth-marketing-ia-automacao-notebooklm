# Zellon AI V1.0 Brasil: pacote de publicação em produção (PREPARADO, NÃO EXECUTADO)

Só executar com a autorização final do responsável. Nada aqui foi aplicado na produção (`mxeazufhstmdvpvhfjhw`, Vercel `reelsflow`).
Base validada: homologação `oejdfucnvrsusdbjkfmm` (58 migrations), app `dpl_5wd8vdg9…`, código `claude/zellon-estabilizacao`.

## 0. Pré-condições (todas obrigatórias)
- [ ] `docs/LANCAMENTO_CHECKLIST.md`, item 1, sem ⛔: cadastro, confirmação, recuperação, pagamento → plano, cancelamento, estorno.
- [ ] Domínio de e-mail verificado no Resend; remetente final definido.
- [ ] Conta Asaas de produção em nome da empresa (CNPJ), webhook cadastrado para `https://<domínio>/api/billing/asaas/webhook`.
- [ ] Decisão de armazenamento (R2 ou teto beta de 200 MB por workspace).
- [ ] Backup da produção feito no mesmo dia (`docs/` backup/restore) e restauração testada numa cópia.

## 1. Banco (produção): migrations na ordem
- **Antes:** comparar `supabase_migrations.schema_migrations` da produção com a homologação. Aplicar **só** as que faltam, uma por vez, na ordem do repositório (`supabase/migrations/2027010*_*.sql`, 55 → 62, e anteriores se faltarem).
- **Ferramenta:** nunca `supabase db push`.
- **Depois de cada uma:** testes do repositório (`scripts/test-db.sh`) já aprovados; conferir na produção o md5 das funções alteradas igual ao da homologação.
- **Rollbacks:** `supabase/rollback/` (a 62 tem reversão testada). Para as outras, seguir a seção de reversão de cada migration.
- **NÃO levar para a produção:** plano `teste_homolog`, schema `backup_plano_teste` e os gatilhos `zz_guarda_teste_homolog`. São artefatos só da homologação e não estão em migrations.

## 2. Variáveis da Vercel de produção (nomes; valores só no painel)
| Variável | Produção |
|---|---|
| `NEXT_PUBLIC_SITE_URL` | `https://<domínio final>` |
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SERVICE_ROLE_KEY` | do projeto de produção (nunca os da homologação) |
| `ASAAS_API_KEY` | chave `$aact_prod_…` |
| `ASAAS_ALLOW_LIVE` | `1` (sem isso o app recusa a chave de produção; é a trava contra cobrança acidental) |
| `ASAAS_WEBHOOK_TOKEN` | token novo, diferente do da homologação |
| `AUTH_RATE_SECRET`, `CRON_SECRET`, `BILLING_RECONCILE_TOKEN`, `AI_SERVER_KEY` | valores novos |
| `GROQ_API_KEY`, `TRANSCRIBE_ENABLED`, `CLIPS_AI_ENABLED` | conforme o orçamento de IA aprovado |
| `ENABLE_SIMULATED_ACCOUNTS` | **ausente ou 0** (na homologação está ligado) |
| `STRIPE_WEBHOOK_SECRET` | remover, se a Stripe não for usada no Brasil |
| `S3_*`, `NEXT_PUBLIC_STORAGE_DRIVER` | só se a R2 for aprovada (`docs/R2_VALIDACAO_REAL.md`) |
| Build | `ZELLON_LANDING_V5=1` |

## 3. Supabase Auth (produção)
- **URLs:** Site URL = domínio final; Redirect URLs = `https://<domínio>/**`.
- **SMTP:** Resend com o remetente do domínio verificado.
- **Modelos de e-mail:** em português (anexo do checklist).
- **Confirm email:** ligado.

## 4. Publicação e verificação (mesma bateria da homologação)
1. Deploy de produção a partir do commit aprovado. Anotar o deploy anterior para rollback.
2. **Verificações:** páginas públicas 200; webhook sem token e com token falso 401; editor sem login 307.
3. **Conta real do responsável, com valor mínimo:** cadastro, e-mail, workspace, envio, exportação, assinatura, cancelamento e estorno.
4. **Rollback do app:** promover o deploy anterior. **Do banco:** só com backup e a reversão de cada migration. Ordem: primeiro o app, depois o banco.

## Adendo rodada 21: D1 (checkouts abandonados)
- Incluir a migration `20270109000063_billing_asaas_abandon.sql` depois da 62 (rollback: `supabase/rollback/20270109_rollback_migration_63.sql`).
- Variável `ASAAS_ABANDON_CANCEL`:
  - publicar primeiro **sem** ela (simulação) e conferir no log `[billing] reconcile` o campo `abandon.wouldAbandon`;
  - só depois definir `1`.
  - Isso exige autorização, porque remove assinaturas no Asaas e a remoção não tem volta.

## Adendo rodada 23: D2, D3, D4, texto de armazenamento e infraestrutura de produção
**Migrations adicionais, na ordem, depois da 63:**
- `20270110000064_billing_payments_mark_missing.sql` (D3). Rollback: `supabase/rollback/20270110_rollback_migration_64.sql`. Aplicar **antes** de publicar o app.

**App (sem migration):**
- D2: datas no horário de Brasília.
- D4: recontratação após estorno ou inadimplência, encerrando a assinatura anterior no Asaas.
- O texto de armazenamento passa a mostrar o disponível hoje.

**Variáveis de produção, ordem segura:**
1. Publicar sem `ASAAS_ABANDON_CANCEL` (simulação).
2. Conferir `abandon.wouldAbandon` no log da primeira conciliação.
3. Definir `ASAAS_ABANDON_CANCEL=1`.

**Infraestrutura de produção, situação lida em 28/12/2026 e decisão pendente do responsável:**

| Item | Hoje | Necessário para vender | Custo estimado |
|---|---|---|---|
| Supabase | Organização **Free**; projeto marcado como produção (`mxeazufhstmdvpvhfjhw`) **pausado** | Projeto ativo em plano **Pro** (sem pausa por inatividade, backup diário, 8 GB de banco, 100 GB de armazenamento) | US$ 25/mês |
| Vercel | Time no plano **Hobby** (uso não comercial) | **Pro** | US$ 20/mês por membro |
| Armazenamento de mídia | Supabase Storage com teto global de 900 MB (526 MB usados) e 200 MB por workspace | Cloudflare R2 (código pronto; guia em `docs/R2_VALIDACAO_REAL.md`) | US$ 0 até 10 GB; depois US$ 0,015/GB-mês; tráfego de saída grátis |
| E-mail | Resend com remetente de teste (só entrega ao dono da conta) | Domínio próprio verificado + SMTP do Supabase Auth | Domínio ~R$ 40/ano; Resend grátis até 3.000 e-mails/mês |
| Cobrança | Asaas Sandbox (conta pessoal) | Conta Asaas **empresarial (CNPJ)** + chave de produção + `ASAAS_ALLOW_LIVE=1` | Por cobrança: Pix/boleto R$ 1,99; cartão ~1,99–3,49% + R$ 0,49 |

**Capacidade sem R2:** 900 MB no total, então só cabem cerca de 4 workspaces usando a cota cheia de 200 MB. **Não vender o plano Pro com 50 GB antes do R2.** A tela já informa o disponível hoje.

**Cadastro sem assistência:**
- Na produção, `app.beta_settings.invite_only` nasce **falso** (padrão da migration 52), então o cadastro fica aberto.
- Na homologação ele foi ligado manualmente. Não copiar essa configuração.

**Monitoramento existente:**
- Batimento do worker em `worker_heartbeats`.
- Conciliação diária: HTTP 207 quando algo falha; log `[billing] reconcile`.
- `billing_events` com status `failed`.
- `storage_capacity.service_full` bloqueia envios com o armazenamento cheio.
- Auditoria em `audit_logs`.

**Não há** endpoint de saúde nem alerta externo. Recomendado na produção: um monitor externo gratuito de disponibilidade apontando para a página inicial e para `/login`, a configurar pelo responsável.

**Publicação nas redes:** não validada com conta real; depende da aprovação do app na Meta e da conta Zernio. A fila da homologação tem 3 tarefas antigas do workspace de demonstração, importadas em 07/12, que não representam falha de execução.
