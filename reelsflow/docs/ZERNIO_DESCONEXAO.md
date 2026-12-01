# Desconexão na Zernio de contas removidas (preparada, NÃO implantada)

Corrige o item 2 da auditoria (`AUDITORIA_EXCLUSAO_PRIVACIDADE.md`): remover/desconectar uma conta, excluir um
workspace ou excluir a conta do usuário não desfazia a autorização na Zernio.

## Como funciona
1. **Migration `20261201000018_zernio_disconnect_queue.sql`** — tabela `zernio_disconnect_queue` (sem acesso
   para usuários) e gatilhos em `social_accounts`:
   - `after delete` (inclui as exclusões **em cascata** de workspace/usuário): guarda `external_account_id`,
     perfil, conta de origem e workspace **antes** de a linha sumir; motivo `account_removed` ou
     `workspace_deleted`;
   - `after update of status` → `disconnected`: motivo `account_disconnected`;
   - reconexão da mesma conta (nova linha ativa ou volta a `active`) **cancela** o pedido pendente;
   - no máximo **um pedido pendente** por conta Zernio (índice único parcial → idempotente).
2. **Worker** (`processZernioDisconnects`, a cada ciclo, depois da sincronização da Zernio):
   - interruptor `ZERNIO_DISCONNECT_ENABLED` (segredo da função `worker-tick`): **desligado por padrão** — a fila
     acumula, nenhuma chamada é feita;
   - conta **compartilhada** (outra linha ativa usa a mesma conta Zernio) → `skipped_shared`, sem chamada;
   - conta **protegida** (`settings.zernio_keep_on_remove = true`, para contas do operador) → `skipped_protected`;
   - `DELETE /v1/accounts/{id}`; sucesso ou **404** → `done`;
   - erro → nova tentativa com espera de 1, 2, 4… min (até 6 h); após 8 tentativas → `failed` + alerta
     operacional `zernio_disconnect_failed` ("desconecte manualmente no painel da Zernio");
   - lote reservado com `for update skip locked`: ciclos simultâneos não repetem chamadas.
3. **Bundle** `worker-tick/worker.bundle.js` regenerado (`apps/worker/scripts/build-edge.mjs`).

## Testes (`apps/worker/test/zernio-disconnect.test.ts`, 14, banco real + Zernio simulada)
Remoção, desconexão sem duplicar, cascata de workspace, cascata de usuário, cancelamento por reconexão,
idempotência, permissões (usuários sem acesso), desligado não chama, ligado chama uma vez, conta compartilhada,
conta protegida, 404 idempotente, retentativas até `failed` + alerta, ciclos simultâneos sem chamada dupla.

## Implantação (cada passo com autorização)
1. Migration em produção (cria tabela e gatilhos; não altera dados existentes).
2. **Antes de ligar:** decidir se a conta Instagram atual (conectada pelo operador) deve receber
   `settings.zernio_keep_on_remove = true`.
3. Implantar `worker-tick` com o bundle novo (interruptor desligado) e observar a fila.
4. Ligar `ZERNIO_DISCONNECT_ENABLED=true` (segredo da função) após aprovação.
Rollback: desligar o interruptor (efeito imediato); reimplantar `worker-tick` v6. A tabela pode permanecer.
