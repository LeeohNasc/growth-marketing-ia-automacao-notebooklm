# CriaFlow V2.0 — Release Candidate e Go/No-Go

Data: 06/12/2026 · Prazo: 14/12/2026 · RC: `claude/criaflow-studio-ai` @ `8d61d37` (contém `main` + PRs #25–#29)
Produção consultada **só em leitura**. Nenhum deploy, merge, migration, secret ou publicação foi feito.

## Decisão: **NO-GO hoje · GO condicional**

O código da V2.0 está pronto (todas as suítes verdes, migrations validadas sobre o esquema de produção, rollback do app
comprovado). O lançamento está **bloqueado por 2 P0 operacionais** que só você pode destravar. Se forem resolvidos até
~11/12, o lançamento em 14/12 é viável. Se não, **manter a V1.0** e adiar a V2.0.

---

## 1. Checklist final

| # | Item | Status | Evidência |
|---|---|---|---|
| 1 | Branch integrada contém `main` e a pilha #25–#29 | ✅ | `main ⊂ RC`, 38 commits à frente |
| 2 | CI (`verify`) no RC | ✅ | sucesso no commit de cabeça antes deste relatório |
| 3 | Produção = migrations 1–13 do repositório (sem drift) | ✅ | tabelas, colunas e 54 políticas idênticas; 75 funções idênticas após remover comentários |
| 4 | Migrations 19→27 sobre esquema de produção **com dados** | ✅ | 9/9 aplicadas (< 1 s), **0 linhas alteradas** em todas as tabelas, 0 arquivos/usuários perdidos |
| 5 | Regressão V1.0 (banco, RLS, worker, publicação Zernio/Meta, agendamento) | ✅ | banco 209/209 · worker 135/135 (+5 ignorados) em 3 de 4 execuções (ver R6) |
| 6 | Domínio, conectores, tipos, lint, build | ✅ | 144/144 · 3/3 · tsc 0 · eslint 0 · build OK |
| 7 | App E2E (desktop + celular) | ✅ | 82/82 (4 ignorados por desenho) |
| 8 | Render no navegador (Card, Tela Dividida, Studio) | ✅ | 45/45 |
| 9 | Studio até mídia publicável, com worker real (modo Edge) | ✅ | 37/37: exportação 17,7 s → pronta para agendar 22 s → Composer |
| 10 | Autenticação, RLS e isolamento entre workspaces | ✅ | suíte de RLS + roteiro H6 (404, 0 linhas, 42501 em RPCs, Storage negado, leitor só lê) |
| 11 | Rollback do app (V1 sobre esquema V2) | ✅ | suítes da `main` sobre o esquema com 25–27: 195/195 e 131/131 |
| 12 | Stripe sem cobrança real | ✅ | cobrança **desligada em produção** (sem chave); chaves *live* recusadas sem `BILLING_ALLOW_LIVE` |
| 13 | **Backup de produção com restauração comprovada** | ❌ **P0** | plano Free, sem backup automático; procedimento comprovado só localmente |
| 14 | **Publicação real Zernio → Instagram na versão a lançar** | ❌ **P0** | última publicação real: 25/11; o teste real da V1.0 pedido em 04/12 não foi feito |
| 15 | Código-fonte do worker em produção salvo para rollback | ⚠️ | v7 (01/12) não versionado no repo — ver plano |

## 2. Resultados de testes (06/12, no RC)

| Suíte | Resultado |
|---|---|
| Banco/RLS (`supabase/tests`) | 209/209 (4 execuções) |
| Worker integração (publicação, Zernio, Meta, confiabilidade, mídia) | 135 + 5 ignorados — 3/4 execuções verdes; 1 falha em `image.test.ts` sob CPU concorrente, passa isolado (9/9) |
| Domínio + conectores + scripts | 144 + 3 + 3 |
| TypeScript / ESLint / build de produção | OK / OK / OK |
| App E2E | 82/82 |
| Render E2E | 45/45 (+6 longos, executados em 04/12: 30 s, 1 min, 3 min) |
| Studio no app (worker real) | 37/37 |
| Migrations 19–27 sobre réplica do esquema de produção com dados | 9/9, dados intactos |
| Código V1 (`main`) sobre esquema V2 | 195/195 + 131/131 |

## 3. Bloqueios restantes (P0)

1. **Backup sem restauração comprovada** (bloqueio automático). Ação sua: `scripts/backup/backup-restore-verify.sh` na sua
   máquina com a URL do banco em variável de ambiente + cópia dos arquivos do Storage (57 objetos hoje).
2. **Publicação real não verificada** (bloqueio automático "regressão na publicação"). Não há evidência real desde 25/11.
   Ação sua: autorizar 1 publicação real controlada **antes** (V1, valida Zernio hoje) e **depois** do deploy (V2).

## 4. Riscos aceitos (se GO)

| # | Risco | Mitigação |
|---|---|---|
| R1 | Cobrança desligada na V2.0 (planos pagos não lançados) | Stripe só em preview/teste; sandbox real e preços dependem de decisão comercial |
| R2 | `AUTH_RATE_SECRET` ausente em produção → limite de login só por IP (o por e-mail fica desligado, por desenho) | Adicionar o segredo (exige sua autorização); não impede uso |
| R3 | Conta **simulada** ativa no workspace de produção | Interface V2 identifica contas simuladas; recomendável desconectá-la |
| R4 | Studio testado só em Chromium; desempenho em aparelhos reais não medido | Aviso na interface; limite de 50 MB bloqueia antes de exportar |
| R5 | Worker em produção (v7) é anterior à `main`; versão exata não identificável | Lançar **sem trocar o worker** (o código V1 já foi validado sobre o esquema V2) |
| R6 | Teste de imagem do worker instável sob carga | Passa isolado e em 3/4 execuções completas; observar |
| R7 | Supabase Free: sem PITR, sem backup automático | Backups manuais antes de cada mudança; avaliar plano pago |

## 5. Dependências externas

Supabase (banco, Auth, Storage, Edge Function `worker-tick`, pg_cron) · Vercel (app; projeto **sem integração Git**, deploy
manual) · Zernio (publicação e contas; chave em segredo da Edge Function) · Instagram/Meta via Zernio · Stripe (desligado em
produção) · e-mail transacional (preparado, desligado) · GitHub (código e CI).

## 6. Plano de implantação (cada passo com sua autorização)

| Passo | Ação | Critério para seguir |
|---|---|---|
| 0 | **Teste real V1** (1 vídeo curto, conta Instagram real, não a simulada) | job `published` + link do post |
| 1 | **Backup** de produção + Storage + restauração isolada | script imprime "COMPROVADA" |
| 2 | Salvar o worker atual: `supabase functions download worker-tick` (guardar em `docs/rollback/`) | arquivos salvos |
| 3 | Merge em ordem #25 → #26 → #27 → #28 → #29 na `main` (não publica nada: Vercel sem Git) | CI verde em cada passo |
| 4 | Migrations 19–27 em produção, uma por vez, na ordem | cada uma sem erro; contagens de linhas iguais |
| 5 | Deploy do app (Vercel, `--prod`) a partir da `main` | `/login` 200; login real ok |
| 6 | **Não** atualizar o worker neste lançamento | — |
| 7 | Smoke em produção: login, Biblioteca, Studio (exportar 30 s), Composer, **1 publicação real** | post publicado com link |
| 8 | Observação 24 h: `worker_heartbeats`, `cron.job_run_details`, jobs com falha, alertas | sem falha nova |

## 7. Plano de rollback

| Falha em | Ação | Tempo estimado (inferência) |
|---|---|---|
| Passo 4 (migration) | Cada migration é atômica: a que falhar não deixa resíduo. Parar; app V1 continua funcionando sobre as já aplicadas (comprovado) | imediato |
| Passo 5/7 (app) | Vercel → promover de volta o deploy anterior (`dpl_C6dh…`, 01/12). Esquema fica (compatível) | minutos |
| Studio com defeito | Mesmo rollback do app; tabela `studio_projects` pode ficar (inerte) ou sair com `docs/rollback/20261204000027_down.sql` | minutos |
| Corrupção de dados | Restaurar o backup do passo 1 (só por isso o passo 1 é bloqueante) | ~1 h |
| Worker (se for trocado no futuro) | Reimplantar o código salvo no passo 2 | minutos |
