# Plano de integração das branches (Stripe, Analytics, Split Screen)

Situação em 02/12/2026, comparada com a `main` em `6e9e364`. **Nada foi integrado**: este documento só
define a ordem, os riscos e os critérios. Cada passo depende de autorização própria.

## Estado das branches

| Branch | Commits à frente / atrás da main | Base | Migrations novas | Situação |
| --- | --- | --- | --- | --- |
| `claude/reelsflow-saas-platform-14055d` | 11 / 13 | `e77ef03` (30/11) | `20261121000012_billing_stripe` | Stripe Checkout/Billing em modo de teste, landing comercial, marca R. Também contém documentos já levados à main por outros PRs |
| `claude/reelsflow-analytics` | 9 / 54 | `8829740` (21/11) | `…000012_billing_stripe` + `20261122000013_content_metrics` | Métricas das redes via Zernio; **inclui os 2 commits de cobrança** |
| `claude/reelsflow-split-screen` | 12 / 48 | `7e540c9` (21/11) | `…000012`, `…000013` + `20261123000014_split_projects` | Editor Split Screen; **inclui cobrança e analytics**. Sem legendas automáticas nem edição em massa |
| `claude/reelsflow-rls-perf` | 1 / 43 | `5798a50` | `20261123000016_rls_member_ids` | Otimização de RLS, não aplicada |
| `claude/reelsflow-zernio-desconexao` (PR #6) | 4 / 0 | `6e9e364` | `20261201000018_zernio_disconnect_queue` | Pronta, aguardando autorização de merge |
| `claude/reelsflow-session-revocation`, `claude/reelsflow-nav-perf` | — | — | — | **Já estão na main** com outros commits (`git cherry` mostra patches equivalentes). Podem ser arquivadas |

O arquivo `20261121000012_billing_stripe.sql` é idêntico nas três primeiras branches (mesmo SHA-256).
As três formam uma **pilha**: Split → Analytics → Cobrança.

## Problema principal: ordem das migrations

A produção já tem migrations com data **posterior** às das branches (15, 17, 19). Datas de 21 a 23/11
entrando depois de 25/11 e 01/12:

- quebram a ordem que o `supabase db push` espera: ele recusa migrations "antigas" sem `--include-all`;
- rodam antes da 15, da 17 e da 19 num banco limpo (testes e CI), o que pode gerar comportamento diferente
  do que roda em produção.

**Decisão proposta:** ao integrar, **renumerar** cada migration para uma data nova, maior que a última da
main naquele momento (hoje, a 20 desta Fase 1), sem mudar o conteúdo. Fazer isso uma vez, em ordem.

## Ordem recomendada

1. **PR #6 (desconexão Zernio)** — pronto, já na base atual. Migration 18.
2. **Fase 1 estrutural (este PR)** — migration 20.
3. **Cobrança (Stripe)** — reaplicar os 2 commits de cobrança (`1ca4be3`, `c8b7c3b`) sobre a main atual,
   em branch nova; renumerar a migration 12 para `2026120X…_billing_stripe`. Landing e marca ficam **fora**:
   dependem da decisão sobre a identidade CriaFlow.
4. **Analytics** — reaplicar só os commits próprios (sem os de cobrança, já integrados no passo 3); renumerar
   a 13. Depende do plano Zernio com métricas.
5. **Split Screen** — reaplicar só os commits próprios; renumerar a 14. Revisão técnica antes (prévia,
   renderização, armazenamento).
6. **RLS performance** — renumerar a 16; medir de novo antes de aplicar.

### Andamento (03/12/2026)

- Passo 3 (cobrança): integrado na main (catálogo versionado, migrations 21–23 no repositório; produção ainda está na 18, as 19–24 aguardam o Gate B).
- Passo 5 (Split Screen): portado na branch `claude/criaflow-split-screen` antes do passo 4, porque não depende
  de analytics. Só os 2 commits próprios (`0db809c`, `e96d063`); migration renumerada para
  `20261204000025_split_projects.sql` sem mudança de conteúdo; `split_projects` incluída na exportação LGPD.
  Verificado: typecheck, lint, build, domínio (111), conectores (79), banco limpo com todas as migrations (200),
  worker (131), renderização real no Chromium (39, dos quais 6 da Tela Dividida) e homologação local no app real
  (`scripts/homolog/split-local.sh`, 26/26). Legendas automáticas e edição em massa **não existem** ainda.
- Passo 4 (analytics): pendente; a migration passará a ser a 26.
- Passo 6 (RLS): pendente; passará a ser a 27.

Cada passo é um PR separado, com CI verde (typecheck, lint, testes de unidade, de banco e E2E) e **sem
aplicar nada em produção** até nova autorização.

## Conflitos esperados (inferência pela lista de arquivos; confirmar ao reaplicar)

- `apps/web/app/w/[workspace]/billing/page.tsx`, `overview/page.tsx`, `analytics/page.tsx`, `create/page.tsx`
  e `app/page.tsx` mudaram na main depois da base das branches (navegação em 5 áreas, publicação rápida,
  Fase 1). Reaplicar à mão, preservando a navegação atual.
- `lib/database.types.ts`: regenerar depois de cada migration.
- `supabase/functions/worker-tick/worker.bundle.js`: regenerar com `apps/worker/scripts/build-edge.mjs`
  quando o worker mudar (analytics sincroniza métricas no worker).

## Critério para cada integração estar concluída

- Migrations renumeradas e aplicadas num banco limpo na ordem final, com testes de banco verdes.
- Nenhuma tela anuncia recurso indisponível. Métricas que a rede não fornece aparecem como "não fornecido".
- Capturas antes e depois em 1440, 1280, 834, 390 e 320 px; zero violações novas do axe.
- Para a cobrança: só chaves de **teste** da Stripe, validação no sandbox e nenhuma cobrança real.
