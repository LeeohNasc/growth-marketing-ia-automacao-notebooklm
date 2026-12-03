# Gate A — Integração definitiva (checklist de merge)

Preparado em 03/12/2026; revisão final 02/12 23:50 UTC. **Nenhum merge foi feito.** Cada merge exige autorização explícita; o Gate A não autoriza
B–G. Base: `main` = `739f82a`.

## 1. Merge não altera produção (comprovado)
| Sistema | Configuração verificada (leitura) | Prova |
|---|---|---|
| Vercel `prj_vsoymCPJZ0S7b5JDzRrZqFLd4Jur` | `link: null` (sem repositório Git conectado), `gitProviderOptions.createDeployments: "disabled"`, sem deploy hooks | todos os deployments têm `source: cli`; o merge do PR #9 na `main` (02/12 03:33 UTC) **não gerou deploy** (último de produção: 01/12 04:26) |
| Supabase `mxeazufhstmdvpvhfjhw` | sem branches (integração Git de migrations não usada) | a migration 20 está na `main` desde 02/12 e **não** foi aplicada (produção segue com 13 migrations) |
| Edge Functions | deploy só manual; `worker-tick` v7 importa o bundle por **commit fixo** (`…/6e9e364…/worker.bundle.js`) | versões 7/3/2 inalteradas após o merge do #9 |
| Cron (pg_cron) | jobs no banco, chamam a função publicada | não leem o repositório |
| GitHub Actions | só `reelsflow-ci.yml` (typecheck, lint, testes, build, E2E) — nenhum passo de deploy, nenhum segredo de produção | arquivo no repositório |
| Webhooks do repositório | não listáveis por esta sessão (403) | irrelevante para a Vercel (projeto sem vínculo Git) |

**Como manter assim:** não conectar o repositório ao projeto Vercel nem ativar a integração GitHub do Supabase antes
do Gate D; não alterar o `import` fixo do `worker-tick` v7. Risco residual: deploy manual (`vercel --prod`,
`supabase functions deploy`) por alguém com acesso — fora do merge.

## 2. Ordem, método e dependências
Método: **"Create a merge commit"** em todos (foi o que se simulou; squash em PRs empilhados reapresenta commits).
`delete_branch_on_merge = false` (as bases empilhadas não somem).

| # | PR | Commit | Base | Depende de | Após o merge |
|---|---|---|---|---|---|
| 1 | #17 histórico de migrations | 71b972d | main | — | — |
| 2 | #10 exportação LGPD | a5c3c4e | main | (usa `auth_rate_check` do #18 se existir; sem ele, limite local) | — |
| 3 | #11 limite da reconciliação | 3bf4843 | main | — | — |
| 4 | #12 reenvio de confirmação | 1e7afb0 | main | — | trocar base do #18 para `main` |
| 5 | #13 conexão Zernio | aa020b4 | main | — | — |
| 6 | #18 limite de autenticação | be0b78e | #12 | #12 | — |
| 7 | #14 planos e quotas | 27093ce | main | — | trocar base do #15 para `main` |
| 8 | #15 Stripe | 0cc1559 | #14 | #14 | trocar base do #16 para `main` |
| 9 | #16 gestão da assinatura | 5e92322 | #15 | #15 | — |
| 10 | #20 docs do Gate A/RC e simulação | (último commit do #20) | main | todos acima — sozinho não contém as migrations 21–24 que a simulação usa | — |

**Simulação da sequência real** (merges `--no-ff` a partir da `main`, na ordem acima): **9/9 sem conflito**; bundles
`worker.bundle.js` e `connect.bundle.js` regenerados depois = **idênticos** ao resultado dos merges automáticos. A branch
`claude/criaflow-integracao-rc` (#19) tem exatamente esse código (diferença só nos docs/scripts de RC).

Conflitos eliminados na origem nesta etapa: testes do #12 movidos para `e2e/resend.spec.ts`; `AUTH_RATE_SECRET` do #18
movido para junto das chaves de servidor no `.env.example`.

## 3. Por PR
| PR | O que entra | Ativa algo em produção ao fazer merge? | Testes | Riscos | Aprovação | Reversão |
|---|---|---|---|---|---|---|
| #17 | `scripts/migration-history.mjs`, snapshot (hashes), trava em `pnpm test` | não | 3/3 node:test | trava falha se alguém editar migration aplicada (intencional) | CI verde | revert do merge |
| #10 | rota `/account/export`, módulo de domínio | **sim no próximo deploy web** (a rota passa a existir) — só após Gate D | domínio 100; local 27/27 | conformidade LGPD sem parecer jurídico | CI + revisão | revert; sem dados |
| #11 | worker: limite da reconciliação que falha | **só no deploy do worker v8** (Gate C) | worker 131 | muda `needs_review` em falhas permanentes | CI | revert; worker v7 continua |
| #12 | formulário de reenvio | após Gate D | E2E `resend.spec.ts`; local 3 casos | — | CI | revert |
| #13 | Edge Function `zernio-connect`, card em Contas | não: desligado (`ZERNIO_SELF_CONNECT`) e função não publicada | conectores 79, Deno 2/2, UI 8/8 | depende de confirmação comercial da Zernio | CI | revert |
| #18 | limitador nas ações de auth, `Sb-Forwarded-For`, migration 24 | só após Gate B (migration) + Gate D; sem a 24 o app libera | banco 7 + trava 5; local login 4/4, reenvio 11ª limitada | `Sb-Forwarded-For` sem efeito até ligar IP forwarding (Gate E) | CI | revert; rollback 24 |
| #14 | migration 21 (catálogo/quotas) | só após Gate B; limites atuais preservados | 21 | gatilhos novos em `publication_jobs`/`media_assets` (+0,05 ms/transição medido) | CI | rollback 21 |
| #15 | migration 22, rotas Stripe, tela de plano | após B + D; cobrança indisponível sem segredos (Gate E) | 28 + E2E rotas + local 20/20 | `STRIPE_PRICE_*` antigas no preview (sem uso) | CI | rollback 22 + revert |
| #16 | migration 23, portal, cancelar/reativar | idem | 33 (inclui 28) | portal real não testado | CI | rollback 23 + revert |

## 4. Bateria executada na integração (03/12, código idêntico ao pós-merge)
| Suíte | Resultado |
|---|---|
| typecheck, lint | ok |
| domínio / conectores / scripts | 100 / 79 / 3 |
| banco (RLS, cobrança, quotas, auth-rate, trava das ações de auth) | 195/195 |
| worker | 131 + 5 pulados no CI → **os 5 rodados à parte contra o Supabase local: 5/5** |
| Deno | `check` ok nas 4 funções; `zernio-connect` 2/2 |
| E2E (env de CI) | 82 + 4 pulados (rotas de cobrança só no projeto desktop; não dependem de viewport) |
| App real + Supabase local | cobrança 20/20 · Zernio 8/8 · exportação 27/27 · login com limite 4/4 · reenvio 10 ok + 11º limitado |
| Acessibilidade | 15 telas × claro/escuro × 1280/390: 60/60, axe 0, status 200 |
| Migrations 19–24 (dados sintéticos) | 40–154 ms; integridade idêntica; rollback 24→20 e reaplicação limpos |

Pulados que não bloqueiam: 5 testes de Storage do worker exigem Supabase local com chave secreta (rodados à parte:
5/5); 4 testes E2E de rotas de cobrança são marcados só para desktop.

## 5. Critérios para aprovar cada merge
CI verde no último commit · `mergeable_state = clean` · base correta (ver tabela) · depois do merge: CI verde na `main`.
Ao final dos 9: `pnpm typecheck && pnpm lint && pnpm test && pnpm test:db` na `main`; rebuild dos bundles sem diferença.

## 6. Reversão do Gate A
Merges não implantam nada; reverter = `git revert -m 1 <merge>` em ordem inversa (16 → 17). Nenhum dado ou
configuração de produção é tocado pelo Gate A.

## 7. Verificação final (02/12, 23:50 UTC)
**SHAs finais** (último commit de cada branch): #17 `71b972d` · #10 `a5c3c4e` · #11 `3bf4843` · #12 `1e7afb0` ·
#13 `aa020b4` · #18 `be0b78e` · #14 `27093ce` · #15 `0cc1559` · #16 `5e92322` · #20 (este) · `main` `739f82a`.

**CI (workflow `verify`, push e pull_request no último commit):** #10, #11, #13–#20 verdes. #12: run de push verde
(2m39s); o run de pull_request travou no passo `apt-get install ffmpeg` (infraestrutura do runner, sem relação com o
código — o mesmo commit passou no run de push), foi cancelado e reexecutado.

**Sequência real simulada** (`--no-ff` a partir da `main`, ordem da §2, incluindo o #20 no fim): 10/10 sem conflito;
árvore final `efeb2dd` **idêntica** à da branch de integração #19, onde rodou a bateria da §4; rebuild dos bundles sem
diferença.

**Empilhamentos:** #14 ⊂ #15 ⊂ #16 e #12 ⊂ #18 (ancestralidade confirmada). Após o merge da base, trocar a base do PR
seguinte para `main` antes de mesclá-lo (`PATCH /pulls/{n}` com `base=main`) e esperar o CI.

## 8. Riscos remanescentes do Gate A
| Risco | Probabilidade | Mitigação |
|---|---|---|
| CI instável por infraestrutura (apt) | baixa | reexecutar o job; não é critério de código |
| Merge feito com "Squash" nos empilhados | média se não orientado | usar "Create a merge commit" (simulado); squash força rebase dos seguintes |
| Deploy manual por terceiros após o merge (`vercel --prod`, `functions deploy`) | baixa | fora do Gate A; Gates C/D exigem autorização |
| Código novo na `main` sem migrations aplicadas | nenhum efeito até deploy | web publicada antes do Gate B: limitador libera (falha aberta); telas de cobrança ficam indisponíveis sem segredos |

## 9. Rollback do Gate A
Nada em produção muda. Para desfazer na `main`: `git revert -m 1 <merge>` na ordem inversa (#20 → #16 → #15 → #14 →
#18 → #13 → #12 → #11 → #10 → #17), por PR de reversão com CI verde. Branches originais são mantidas
(`delete_branch_on_merge = false`) para reabrir se necessário.

## 10. Execução do Gate A (03/12/2026, autorização do usuário: merges na `main` apenas)
Método: "Create a merge commit" via API, com o SHA do PR fixado; um PR por vez; antes de cada merge: estado aberto,
SHA esperado, base `main`, `mergeable_state = clean`, CI verde; depois: árvore da `main` comparada à árvore esperada
(pré-calculada pela simulação), CI da `main` concluído e último deploy da Vercel inalterado.

| # | PR | Commit integrado | `main` após o merge | Árvore = esperada | CI da `main` | Deploy Vercel novo |
|---|---|---|---|---|---|---|
| 1 | #17 | 71b972d | 29b7621 | sim | success | não |
| 2 | #10 | a5c3c4e | 0db0025 | sim | success | não |
| 3 | #11 | 3bf4843 | 4bc04b5 | sim | success | não |
| 4 | #12 | 1e7afb0 | a184723 | sim | success | não |
| 5 | #13 | aa020b4 | d8d65f5 | sim | success | não |
| 6 | #18 (base trocada de #12 para `main` antes; diff só com os 9 arquivos dele) | be0b78e | be3a1cd | sim | success | não |
| 7 | #14 | 27093ce | 11de708 | sim | success | não |
| 8 | #15 (base trocada para `main`) | 0cc1559 | 8cb3e88 | sim | success | não |
| 9 | #16 (base trocada para `main`) | 5e92322 | 798960e | sim | success | não |
| 10 | #20 (este) | ver histórico do PR | ver relatório | — | — | — |

**Bateria na `main` `798960e`** (código final; idêntico ao #19 validado — diff fora de `docs/` e scripts de RC vazio):
typecheck e lint ok · domínio 100 · conectores 79 · scripts 3 · banco 195/195 · worker 131 + 5 pulados no CI, os 5
rodados à parte contra o Supabase local (5/5) · Deno `zernio-connect` 2/2 · E2E 82 + 4 pulados (rotas de cobrança só no
projeto desktop).

**Produção conferida (leitura) antes e depois:** 13 migrations registradas (sem as tabelas das migrations 21 e 24) ·
Edge Functions `worker-tick` v7, `delete-account` v3, `meta-data-deletion` v2 · último deploy Vercel
`dpl_C6dhxcUg9mVspynKb2FHDBDmftpS` (01/12) · Supabase sem branches.

**PR #19** (integração temporária): permanece aberto e **não** foi mesclado; pode ser fechado após o Gate A.

**Problemas encontrados na execução:** nenhum. (Antes da execução: run de CI do #12 travado no `apt-get`, reexecutado.)
