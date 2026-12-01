# Desconexão na Zernio de contas removidas (preparada, NÃO implantada)

Corrige o item 2 da auditoria (`AUDITORIA_EXCLUSAO_PRIVACIDADE.md`): remover/desconectar uma conta, excluir um
workspace ou excluir a conta do usuário não desfazia a autorização na Zernio. Nada foi aplicado em produção e
nenhuma conta real foi usada nos testes.

> **Importante:** uma desconexão **já enviada à Zernio não pode ser cancelada nem desfeita** pelo ReelsFlow.
> Cancelamento só é possível enquanto o pedido está pendente (espera de 10 min ou entre tentativas). Se a conta
> for reconectada depois do envio, o sistema registra `done_reconnected`, abre o alerta
> `zernio_disconnect_race` e a conta precisa ser reconectada manualmente.

## Garantias e onde estão testadas
| Garantia | Implementação | Teste |
|---|---|---|
| Fila durável, sobrevive à cascata | tabela sem FK; gatilhos `after delete` | cascata de workspace e de usuário |
| Idempotência | índice único de pedido aberto; 404 = concluído | idempotência; prazo vencido + 404 |
| Espera inicial de 10 min | `next_attempt_at` padrão `now() + 10 min` | "antes da espera nada é chamado"; reconexão na espera cancela |
| Reivindicação atômica e recuperação | `UPDATE … and not exists(linha ativa)`; prazo de 120 s | conta compartilhada; ciclos simultâneos; prazo vencido |
| Contas preexistentes protegidas (inclui Pipocou) | `zernio_keep_on_remove = true` na migration | regra da migration; conta protegida |
| Reconexão durante a chamada | `reconnected_at` + verificação pós-chamada | concorrência (sucesso e falha) |
| Retentativas e alertas | espera 1→360 min; 8 tentativas; `zernio_disconnect_failed` | retentativas até `failed` + alerta |
| Interruptor desligado por padrão | `ZERNIO_DISCONNECT_ENABLED === "true"` | "desligado não chama a Zernio" |

## Como funciona
1. **Migration `20261201000018_zernio_disconnect_queue.sql`**
   - Tabela `zernio_disconnect_queue` (sem acesso para usuários comuns).
   - Gatilhos em `social_accounts` guardam `external_account_id`, perfil, conta de origem e workspace **antes**
     de a linha sumir — inclusive nas exclusões **em cascata** de workspace e usuário. Motivos:
     `account_removed`, `account_disconnected`, `workspace_deleted`.
   - No máximo **um pedido aberto** (pendente ou em andamento) por conta Zernio.
   - **Espera de 10 min** antes da primeira tentativa.
   - Reconexão da mesma conta: pedido pendente → `cancelled`; pedido **em andamento** → marca `reconnected_at`.
   - **Contas Zernio já existentes na data da migration recebem `zernio_keep_on_remove = true`** (inclui a conta
     Instagram atual da Pipocou): ficam preservadas até uma decisão explícita de remover a marca. Decisões já
     registradas (`true`/`false`) são respeitadas.
2. **Worker** (`processZernioDisconnects`, a cada ciclo, após a sincronização da Zernio)
   - Interruptor `ZERNIO_DISCONNECT_ENABLED` (segredo da função `worker-tick`): **desligado por padrão**.
   - Conta protegida → `skipped_protected`, sem chamada.
   - **Reivindicação atômica:** um único `UPDATE` confere que não há linha ativa com a mesma conta e passa o
     pedido para `in_progress` com prazo de 120 s. Havendo linha ativa → `skipped_shared`.
   - `DELETE /v1/accounts/{id}`: sucesso ou 404 → `done`; se a conta foi reconectada durante a chamada →
     `done_reconnected` + alerta `zernio_disconnect_race` (aviso).
   - Erro → volta a `pending` com espera de 1, 2, 4… min (até 6 h); após 8 tentativas → `failed` + alerta
     `zernio_disconnect_failed` ("desconecte manualmente no painel da Zernio").
   - Prazo vencido (worker caiu no meio) → volta à fila; repetir é seguro (404 = concluído).
3. `worker-tick/worker.bundle.js` regenerado (`apps/worker/scripts/build-edge.mjs`).

## Concorrência: pode desconectar uma conta reconectada?
| Momento da reconexão | Resultado | Evidência |
|---|---|---|
| durante a espera de 10 min | pedido cancelado; **nenhuma chamada** | teste "reconectar durante a espera" |
| entre a seleção e a reivindicação | a reivindicação atômica vê a linha ativa → `skipped_shared`; **nenhuma chamada** | teste "conta compartilhada" |
| durante a chamada à Zernio (sucesso) | a chamada já saiu: a Zernio pode ter desconectado → `done_reconnected` + alerta | teste de concorrência 1 |
| durante a chamada à Zernio (falha) | volta à fila; a próxima rodada vê a linha ativa → `skipped_shared` | teste de concorrência 2 |
| reconexão concluída na Zernio **antes** de o ReelsFlow registrar a linha (janela do OAuth) | não detectável antes da chamada | risco residual (abaixo) |

**Riscos residuais (documentados, não elimináveis só pelo banco):**
1. **Chamada em voo:** uma vez enviado o `DELETE`, ele não pode ser desfeito. Janela = duração da chamada
   (normalmente < 1 s). Mitigação: alerta `zernio_disconnect_race`; a sincronização de saúde (a cada 10 min)
   marca a conta como "requer reconexão" e avisa os administradores do workspace.
2. **Janela do OAuth:** se o cliente reconectar pela Zernio e o `DELETE` chegar antes de o ReelsFlow gravar a
   conexão, a conexão nova pode ser desfeita. Hoje a conexão é feita pelo operador (script), não pelo cliente;
   com conexão de autoatendimento (Etapa 3), a espera de 10 min e a detecção acima continuam valendo. Para
   eliminar: consultar na Zernio a data da conexão antes do `DELETE` — **não implementado** porque a API da
   Zernio usada aqui não expõe esse campo de forma verificada.
3. **Sem transação ao redor da chamada HTTP:** a interface de banco do worker (pooler em modo transação) não
   mantém bloqueio durante a chamada; por isso a proteção é a reivindicação atômica + detecção posterior.

## Testes (`apps/worker/test/zernio-disconnect.test.ts`, 17; banco real + Zernio simulada; 5 rodadas seguidas sem falha)
Gatilhos: remoção com espera de 10 min, desconexão sem duplicar, cascata de workspace, cascata de usuário,
cancelamento na espera, idempotência, permissões. Worker: desligado não chama; espera respeitada e chamada
única; conta compartilhada; conta protegida; **reconexão durante a chamada (sucesso)**; **reconexão durante a
chamada (falha)**; prazo vencido + 404; retentativas até `failed` + alerta; 4 ciclos simultâneos sem chamada
dupla. Migration: proteção das contas existentes respeitando decisões explícitas.

## Implantação (cada passo com autorização própria)
1. Migration em produção → a conta atual (Pipocou) fica protegida automaticamente.
2. `worker-tick` com o bundle novo, **interruptor desligado**; observar a fila (só leitura).
3. Decidir, conta a conta, se remove a proteção.
4. Ligar `ZERNIO_DISCONNECT_ENABLED=true`.
Rollback: desligar o interruptor (efeito no próximo ciclo); reimplantar a versão anterior do `worker-tick`.
A tabela e os gatilhos podem permanecer (só registram pedidos).
