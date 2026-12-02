# Limite de tentativas nas ações de autenticação (migration 24)

Status: implementado e testado localmente; **não aplicado em produção**.

## Problema
Login, cadastro e recuperação chamam o Supabase Auth **a partir do servidor** (server actions). Os limites por IP do
Auth tendem a enxergar o IP do servidor, não o do visitante (**hipótese não confirmada** — verificar nos logs do Auth em
homologação). Consequências possíveis: força bruta sem limite por visitante, ou um ataque esgotando o limite de todos.

## Solução
| Ação | Chaves | Limite |
|---|---|---|
| Login | IP + e-mail · IP | 8 / 15 min · 30 / 15 min |
| Cadastro | IP | 10 / h |
| Recuperação de senha | e-mail · IP | 5 / h · 10 / h |
| Reenvio de confirmação (PR #12, integrar após o merge) | e-mail · IP | 5 / h · 10 / h |

- Valores provisórios (ajustáveis em `app.auth_rate_policy`; cada mudança = nova migration).
- Só hashes SHA-256 de IP e e-mail chegam ao banco; janela fixa; contagem atômica (`insert … on conflict`).
- Na janela bloqueada nem a senha certa entra (impede "acertar" depois de muitos erros). Mensagem igual exista ou não a conta.
- **Falha aberta:** se a função não existir (web publicada antes da migration) ou o banco não responder, a ação segue
  (o Auth mantém os próprios limites). Registro `[auth-rate] … liberando` no log.
- IP: primeiro valor de `x-forwarded-for` (definido pela borda da Vercel).

### Limitações conhecidas
- A função é executável por `anon` (produção não tem service role na Vercel). Alguém pode chamá-la direto e esgotar o
  limite de **recuperação/reenvio** de um e-mail por até 1 h. O login só trava por IP+e-mail juntos.
  Mitigação futura: service role ou segredo do servidor (HMAC nas chaves) — exige configurar variável na Vercel.
- Contagem de cadastro por IP pode afetar redes compartilhadas (escritórios, operadoras com CGNAT): 10/h é folgado.

## Testes
| Suíte | Resultado |
|---|---|
| `supabase/tests/src/auth-rate.test.ts` | 6/6 (limites, 30 simultâneas → exatamente 8, lista branca, formato, sem leitura da tabela, só hashes) |
| banco completo | 135/135 · worker 128 + 5 skipped |
| app local real (Supabase local) | 8ª tentativa vai ao Auth, 9ª recebe "Muitas tentativas… Aguarde 12 minutos"; senha certa bloqueada na janela; outro IP entra; sem a função, login funciona (falha aberta) |
| E2E (env de CI) | 72/72 |
| rollback | diff de schema = 0 |

Rollback: `docs/rollback/20261203000024_down.sql` (o app volta a liberar sozinho).
