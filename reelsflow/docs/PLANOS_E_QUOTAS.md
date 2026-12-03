# Planos, entitlements e quotas (migration 21)

Status: **implementado e testado localmente; não aplicado em produção.** Valores dos planos novos são
**provisórios e não aprovados** — ficam em rascunho até alguém ativá-los.

## Modelo
| Tabela | Papel |
|---|---|
| `billing_plans` | Starter (10) → Business (20) → Pro (30) → Premium (40); `agency` legado (90). `tier` define a ordem de upgrade. |
| `billing_plan_versions` | Limites e recursos por versão. Status `draft → active → retired`. Versão ativa/aposentada é **imutável**: mudar limite = nova versão. Uma ativa por plano. |
| `subscriptions.plan_version_id` | Prende o assinante a uma versão (grandfathering). Nulo = versão ativa do plano. |
| `subscriptions.limits` | Sobrescrita manual por workspace; vence o plano. Chaves validadas. |
| `billing_prices` | Preço por versão × intervalo (mês/ano) × modo (teste/produção), com o `price_…` da Stripe. Imutável (desativar e inserir outro). **Sem acesso do navegador.** Nenhum preço foi semeado. |
| `usage_ledger` | Livro-razão de quotas mensais: `reserved → committed | released`, idempotente por `(workspace, métrica, chave)`. |

Unidade comercial: **workspace**. A chave `workspaces` existe no catálogo, mas **não é aplicada** (exige decidir
cobrança por conta de usuário/agência — pendente).

## Estado inicial (seed)
| Plano | Versão | Status | Observação |
|---|---|---|---|
| starter | 1 | active | = limites atuais da migration 5 (sem mudança para quem já usa) |
| pro | 1 | active | Pro **legado** (migration 5), para quem já estiver nele |
| agency | 1 | active | legado |
| business | 1 | draft | provisório |
| pro | 2 | draft | provisório (novo posicionamento "profissionais e equipes") |
| premium | 1 | draft | provisório |

Chaves de limite: `seats`, `social_accounts`, `accounts_per_platform`, `workspaces`, `videos`, `storage_bytes`,
`max_upload_bytes`, `publications_month`, `uploads_month`, `video_processing_minutes_month`, `ai_credits_month`,
`reports_exports_month`. Ausente = sem limite.
Recursos: `editor_advanced`, `split_screen`, `auto_captions`, `analytics_advanced`, `reports_export`, `approvals`,
`ai_assistant`, `ai_clips`, `priority_support`. `app.has_feature()` existe, mas **nenhuma tela é bloqueada por recurso
ainda** (cada bloqueio entra junto com a funcionalidade, para não esconder o que hoje todos usam).

## Onde os limites são aplicados (backend)
| Limite | Ponto | Concorrência |
|---|---|---|
| contas por rede + total | gatilho em `social_accounts` | trava por workspace |
| assentos | `create_invitation` + gatilho em convites pendentes | trava por workspace |
| vídeos, armazenamento | gatilho em `media_assets` (existente) | — |
| `uploads_month` | reserva ao iniciar o envio, consome ao concluir, libera se falhar | trava por workspace+métrica |
| `publications_month` | reserva ao agendar (no **mês da publicação**), consome ao publicar, libera ao cancelar/falhar/apagar | idem |
| IA, processamento, relatórios | `quota_reserve/commit/release` prontos; **sem consumidor ainda** | idem |

Regras de quota:
- Mesma chave nunca conta duas vezes (retentativas do worker, cliques repetidos).
- Reserva expira (TTL) e deixa de ocupar a quota; `commit` sempre grava (o trabalho já foi feito).
- Consumo confirmado só é estornado com `p_refund = true` (estorno explícito).
- Período = mês no fuso do workspace.
- Backfill na própria migration: publicações já agendadas ou em andamento ganham reserva no mês delas (mesma chave do gatilho; não duplica ao publicar).
- Atingido o limite: erro `plan limit: <métrica>`; a interface mostra a mensagem de `lib/limits-messages.ts`.

## Downgrade (política implementada; sujeita a aprovação)
Nada é apagado nem desconectado. Acima do limite, só **novas** criações ficam bloqueadas.
`workspace_entitlements()` devolve `over_limit` para a tela mostrar o que o cliente precisa ajustar.

## Testes
`supabase/tests/src/billing-catalog.test.ts` (21): comportamento preservado, validação e imutabilidade de versões,
grandfathering, auditoria, permissões (dono, leitor, de fora), quota dentro/no/acima do limite, 20 reservas
simultâneas, isolamento entre workspaces, retentativas, expiração, estorno, upgrade/downgrade, publicações e uploads ligados ao ledger,
contas simultâneas. Suíte completa: banco 148/148, worker 128 + 5 skipped.

Rollback: `docs/rollback/20261203000021_down.sql`. Validado em Postgres efêmero: schema após (todas as migrations
+ rollback) idêntico ao schema sem a 21 (diff de `pg_dump` = 0 linhas), e a migration reaplica sem erro.

## Antes de aplicar em produção (autorização separada)
1. Leitura: `select plan, count(*) from subscriptions group by plan` — confirmar que ninguém usa `pro` esperando os
   limites novos (a v1 ativa é o Pro legado).
2. Aplicar a 21 isoladamente (nunca `db push`; histórico divergente).
3. Medir o custo dos gatilhos em `publication_jobs` (1 insert/update no ledger por transição relevante).
