# Consolidação da `main` — Fase 1, Etapa 1 (30/11/2026)

Objetivo: levar a linha que está em produção (`claude/reelsflow-quick-publish`) para a `main`, sem perder
código e sem tocar no histórico do banco de produção. Nada neste documento foi aplicado em produção.

## 1. O que o PR faz
- `main` (`7e247af`, 08/09) é ancestral da linha de produção: o merge é **direto, sem conflitos**.
- Entra na `main` exatamente o código em produção: app `dpl_4mNPp6…` (commit `cf8e950`) e o pacote do worker
  v6 (`00f3323a`), mais registros de deploy e este documento.
- Nenhuma outra branch é incluída.

## 2. Inventário das branches
| Branch | Fora da produção | Conteúdo | Conflitos | Decisão proposta |
|---|---|---|---|---|
| `quick-publish` | — | produção | — | **PR → main** |
| `session-revocation` | `08ead49` (+ `2b60181`, já superado) | correção do ciclo /login ↔ /w | 0 | Etapa 2: cherry-pick de `08ead49` |
| `nav-perf` | `2b60181` | versão antiga da otimização de navegação | — | arquivar (substituída em produção) |
| `rls-perf` | `d9b1384` | migration 16 + rollback | 0 | etapa própria, renumerada |
| `saas-platform` ⊂ `analytics` ⊂ `split-screen` | 12 commits | landing + identidade, Stripe (mig. 12), métricas (mig. 13 + worker), Tela Dividida (mig. 14) | 4 arquivos: `overview/page.tsx`, `analytics/page.tsx`, `create/actions.ts`, `apps/worker/src/worker.ts` | PRs separados: landing → Stripe (Fase 1) → analytics/Tela Dividida (Fases 2–3) |
| `card-safe-area`, `editorial-card`, `nav-homolog`, `reschedule-fix`, `stability`, `ux-p0` | 0 | já 100% na produção | — | arquivar (remoção só com autorização) |

## 3. Migrations
### Aplicadas em produção (intocáveis)
A produção registrou as versões com o horário de aplicação (não com o nome do arquivo):

| Arquivo no repositório | Versão registrada em produção |
|---|---|
| 20261119000001_foundation | 20261119205511 |
| 20261119000002_media_library | 20261119205621 |
| 20261119000003_scheduling | 20261119210151 |
| 20261119000004_meta_integration | 20261119231816 |
| 20261119000005_teams_limits_analytics | 20261120144812 |
| 20261120000006_production_adjustments | 20261120145533 |
| 20261120000007_worker_schedule | 20261120150946 |
| 20261120000008_pg_net_schema | 20261120155132 |
| 20261120000009_instagram_login | 20261121012119 |
| 20261121000010_zernio_accounts | 20261121012531 |
| 20261121000011_editorial_cards | 20261121024015 |
| 20261123000015_reliability_alerts | 20261123021715 |
| 20261125000017_overdue_draft_fixes | 20261125023702 |

**Atenção:** por essa diferença de nomes, **nunca** rodar `supabase db push` contra produção — a CLI acharia
que nada foi aplicado. Migrations novas seguem sendo aplicadas uma a uma, com autorização. Alinhar o histórico
(`supabase migration repair`) mexe no histórico de produção e fica para uma decisão futura.

### Não aplicadas (nas branches) — renumeração
Recebem número novo **depois da 17**, na ordem em que forem integradas (ex.: `…18_billing_stripe`). As 12, 13, 14
e 16 nunca existirão em produção com esses números. A 12 é idêntica nas três branches em que aparece e
**redefine `app.plan_defaults` e os limites** — antes de integrar, o plano `starter` atual deve ficar idêntico.

## 4. Evidência: banco do zero = produção
Banco limpo (Postgres 16 + shim do Supabase) com as 13 migrations, comparado à produção (somente leitura) por
uma "impressão digital" de 652 objetos:

| Categoria | Objetos | Resultado |
|---|---|---|
| Colunas (public/app) | 361 | idênticas |
| Políticas RLS (public + storage de mídia) | 54 | idênticas |
| Gatilhos | 32 | idênticos |
| Permissões de tabela / coluna | 23 / 21 | idênticas |
| Funções | 75 | 69 idênticas; 6 diferem **só em comentários SQL** (`--`), removidos na aplicação em produção — hash sem comentários idêntico nas 6 |
| Índices | 86 | 85 idênticos; `media_name_trgm_idx` difere só na grafia do operador (`gin_trgm_ops` × `extensions.gin_trgm_ops`, efeito do search_path) |

## 5. Testes executados no commit do PR
| Suíte | Resultado |
|---|---|
| typecheck (todos os pacotes) | ok |
| lint | ok (0 erros/avisos) |
| unitários: domain / connectors | 90 / 67 |
| banco do zero + RLS / worker | 128 / 91 |
| build de produção | ok |
| e2e público (desktop + celular) | 64 |
| Card Editorial (render real, prévia = arquivo) | 33 |
| homologação local: navegação / segurança / Biblioteca no card / Publicação rápida | 31 / 28 / 13 / 16 verificações, 0 falhas |

## 6. Riscos
- Merge na `main` **não implanta nada**: verificado que o projeto da Vercel não está ligado ao Git (`link: null`; todos os deploys vieram da CLI) e que o Supabase não tem branches/integração com o GitHub (lista de branches vazia). Nenhuma migration é aplicada por merge.
- Branches pendentes ficam mais distantes da `main`; cada integração futura passa por PR próprio com testes.
- Diferença de versões das migrations (seção 3): mitigada pela regra de nunca usar `db push` em produção.

## 7. Rollback
O merge é só de código: reverter = `git revert -m 1 <merge>` na `main`. Produção não depende da `main`.
