# RC1 V4.1 — GO/NO-GO

**Decisão: NO-GO para beta controlada no estado atual de homologação. GO condicionado** aos itens da seção "Para virar GO".

## Critérios mínimos

| Critério | Estado | Base |
|---|---|---|
| Sem vulnerabilidade crítica conhecida | ✅ nenhuma crítica | `RC1_V4_1_SEGURANCA.md` |
| Sem falha crítica de isolamento | ✅ | 305 testes de banco/RLS |
| Sem risco conhecido de cobrança errada | ✅ (mocks) / ⚠️ Test Mode real não executado | `RC1_V4_1_STRIPE.md` |
| Auth e billing validados | ✅ auth; ⚠️ billing só por mocks | idem |
| Testes críticos passando | ✅ todas as suítes | `RC1_V4_1_AUDITORIA.md` §3 |
| Migrations verificadas | ⚠️ homolog sim; **produção desconhecida** | inventário |
| Monitoramento e rollback documentados | ✅ rollbacks 43/44 testados localmente; alertas operacionais existentes | `docs/rollback/` |
| **Vulnerabilidade Alta aberta em homolog** | ❌ DoS de IA por chamada direta das RPCs (corrigida só localmente) | ai-abuse.test |
| Beta 5 contas executada | ❌ BLOCKED (aguarda aprovação) | `RC1_V4_1_BETA5.md` |

Não declaro GO com base em testes unitários: o bloqueio principal é uma falha **comprovada** que ainda está ativa em homolog.

## Para virar GO (beta controlada, homolog)
1. Aplicar a migration 44 em homolog + `AI_SERVER_KEY` + deploy do código desta branch (aprovação necessária).
2. Verificar em homolog, com conta descartável: chamada direta de `ai_finish`/`transcribe_begin` → recusada (42501).
3. Executar a beta de 5 contas sem falha Crítica/Alta.
4. Ligar proteção de senhas vazadas no Auth.
5. Decidir: beta **sem** cobrança (Stripe permanece BLOCKED e registrado) ou configurar Test Mode.

Produção continua **fora de escopo** até haver leitura autorizada do estado das migrations de produção.
