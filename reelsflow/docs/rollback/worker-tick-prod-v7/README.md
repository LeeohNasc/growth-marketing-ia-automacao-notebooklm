# worker-tick em produção (versão 7, 01/12) — cópia para rollback

Lida em 12/12 com `get_edge_function` (somente leitura) no projeto de produção. Nada foi alterado lá.

- `index.ts`: igual ao `supabase/functions/worker-tick/index.ts` do commit `6e9e364`, exceto a importação do pacote,
  que aponta para o `worker.bundle.js` desse mesmo commit no GitHub (sha256 `16d109724d2a16184228580b10f612bec03b7eecb7af4e48442d3405aac12215`, conferido).
- `_shared/keys.ts`: idêntico ao atual `supabase/functions/_shared/keys.ts` (conferido com `diff`).
- Sem segredos no código: os valores vêm dos secrets da Edge Function e do Vault.

## Como voltar para esta versão
Implantar a função `worker-tick` com `verify_jwt = false`, entrypoint `index.ts`, arquivos `index.ts` (deste diretório)
e `../_shared/keys.ts`. Só depois de reverter as migrations 30–34, se elas também forem revertidas, porque esta versão
não chama `app.complete_campaign_if_done` (funciona com ou sem a migration 34) e não conhece o planejamento em lote.

Observação: nesta versão `simulatedAccounts` fica LIGADO quando `ENABLE_SIMULATED_ACCOUNTS` não está definido.
O código atual inverte o padrão (desligado). Em produção não há contas simuladas conectadas; confirme antes de voltar.
