# Progresso — Release Candidate (para continuidade entre sessões)

Atualizado: 03/12/2026.

## Feito
- [x] Estado dos PRs #10–#18 conferido (abertos, sem conflito com a `main` 739f82a, CI verde).
- [x] #10: sanitização recursiva, paginação, `meta.complete`, links de 2 h, limite global (commits d76817c, a5c3c4e).
- [x] #18: `Sb-Forwarded-For`, HMAC com `AUTH_RATE_SECRET`, sem limite só-por-e-mail sem segredo, bucket export (2f09a5e).
- [x] #14: backfill de reservas (27093ce); propagado para #15 (19f4d30) e #16 (4253a7f).
- [x] Branch `claude/criaflow-integracao-rc` com os 9 PRs; conflitos resolvidos; reenvio no limitador.
- [x] Testes completos na integração (ver RC §3).
- [x] Simulação de migrations com dados sintéticos (`scripts/rc-migrations-sim.sh`).
- [x] Homologação técnica local (cobrança, Zernio, exportação, auth, UX 60 combinações).
- [x] RC, runbook, diagnóstico de produção somente leitura.

- [x] **Gate A concluído (03/12):** #17, #10, #11, #12, #13, #18, #14, #15, #16 e #20 na `main`, um por vez, árvore
      idêntica à esperada em cada passo, CI da `main` verde, nenhum deploy (ver `docs/GATE_A_INTEGRACAO.md` §10).
      #19 (integração temporária) não mesclado.

- [x] **Gate B0 (03/12, somente leitura):** schema de produção = repositório em 10 categorias; worker v7 compatível com
      19–24 (126 testes); deadlock encontrado e eliminado pelo script de aplicação; rollback da 19 criado.
      **Bloqueio: sem backup restaurável (plano free).** Ver `docs/GATE_B_PRE_IMPLANTACAO.md`.

## Próximos passos (dependem de autorização)
1. ~~Gate A~~ → 2. Gate B (banco: backup, reparo opcional do histórico, migrations 19→24 uma por vez) → 3. Gate C (worker) → 4. Gate D (web) → 5. Gate E → 6. Gate F → 7. Gate G.

## Para retomar
- Testes: `pnpm typecheck && pnpm lint && pnpm test && pnpm test:db`; E2E com env de CI (ver RC).
- Simulação: `bash scripts/rc-migrations-sim.sh`.
- Fluxos locais: `apps/web/test-homolog/billing/` (cobrança). Supabase local: container `sblocal` (docker).
