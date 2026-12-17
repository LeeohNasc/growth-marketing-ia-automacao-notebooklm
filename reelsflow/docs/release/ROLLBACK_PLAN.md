# Plano de rollback: implantação de 14/12/2026

Vale para a sequência de `PRODUCTION_CHECKLIST.md`. Quem decide pelo rollback é você. Eu executo só com autorização.

## Gatilhos

| Sinal (até 2 h depois da janela) | Severidade | Ação |
|---|---|---|
| Migration falhou no meio | Crítica | §1. A migration que falhou já foi desfeita pela própria transação; avaliar antes de descer as anteriores |
| App com 5xx em login, Biblioteca ou Fila, ou tela em branco | Crítica | §3 |
| `worker-tick` com erro repetido, ou `worker_last_seen` acima de 5 min | Alta | §2 |
| Webhook da Stripe com 4xx/5xx repetido, ou plano errado após pagamento | Alta | §4 |
| Dados perdidos ou corrompidos | Crítica | §5 |

## 1. Banco: migrations 40 → 19

- Rodar `docs/rollback/<versão>_down.sql` em **ordem reversa**, da última aplicada até a 20, cada um em uma transação. Apagar a linha correspondente em `supabase_migrations.schema_migrations`.
- **Não reverter a 19.** O down dela é só documental: corrige um bug e não deve ser desfeita.
- 36–40 (IA): a 40, a 39 e a 38 não perdem dados de negócio (a 40 perde só as colunas de pedidos por turno). A 37 apaga as propostas do assistente e remove o agendamento `zellon-ai-purge`. A 36 apaga o histórico de uso da IA. Para só desligar a IA, basta `update ai_settings set enabled=false` (sem descer).
- A 28 só desce se não houver áudios na Biblioteca. Os down 21–24 apagam tabelas de cobrança: só usar se nenhuma venda real tiver acontecido.
- Evidência: cadeia 1→40→19→40 com catálogo idêntico (14/12; antes, 19→35→19→35 em 12/12) (`bash scripts/release/rollback-chain.sh`, em `TEST_RESULTS.md` §3).

## 2. Worker e Edge Functions

- `worker-tick`: reimplantar a v7 guardada em `docs/rollback/worker-tick-prod-v7/`.
- `zernio-connect`: desligar com `ZERNIO_SELF_CONNECT` vazio na Vercel e no Supabase, ou apagar a função. A conexão de contas fica indisponível e a publicação já agendada segue pelo worker.

## 3. App (Vercel)

- *Deployments* → deploy de produção anterior (`dpl_C6dhx…`, de 01/12) → **Promote**. É instantâneo e não mexe no banco.
- Atenção: o deploy de 01/12 não conhece as tabelas novas, mas as migrations 19–39 são aditivas. Validado: o schema novo continua aceitando o app antigo nos testes de cadeia. Se houver erro, descer o banco (§1) depois de promover o app.

## 4. Cobrança (Stripe)

- Stripe → *Developers → Webhooks* → endpoint Live → **Disable**. Os eventos ficam retidos por até 3 dias e podem ser reenviados depois.
- Vercel: apagar `BILLING_ALLOW_LIVE`, que faz o app recusar a chave live, e redeploy. O checkout passa a mostrar "indisponível".
- Assinaturas já criadas continuam na Stripe. Reembolsar ou cancelar só com sua decisão, cliente a cliente.

## 5. Perda de dados

- **Nunca restaurar sobre a produção.** Restaurar o backup do passo 1 do checklist em um projeto **novo**, comparar contagens e hashes (`backup-restore-verify.sh`) e só então decidir.

## 6. Comunicação

- Pausar a fila (`queue_paused`) se o worker estiver instável. Avisar os clientes afetados pelo canal de suporte, que ainda precisa ser definido (`ACOES_DO_RESPONSAVEL.md`).
