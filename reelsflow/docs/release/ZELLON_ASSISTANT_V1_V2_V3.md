# Zellon Assistant — V1 + V2 + V3 com Groq

Data: 13/12/2026 · Branch `claude/zellon-redesign` · PR #35 (rascunho)

> **Resumo honesto.** O código das três versões está implementado, integrado ao app e testado com banco real local,
> app real (`next start`) e um **provedor Groq falso** (SIMULADO). **Nenhuma chamada real à Groq foi feita**: este
> ambiente não tem credencial segura (a chave colada no chat não foi usada e deve ser revogada). Por isso a qualidade
> das respostas, a escolha das ferramentas pelo modelo real, a latência e o custo real **não estão validados**.
> Veredito: **NO-GO para lançamento** até a validação real (seção 15).

---

## 1. V1 — Assistente de chat, ajuda, navegação e conteúdo

| Requisito | Situação | Onde |
|---|---|---|
| Chat com Groq em streaming | Implementado (AI SDK `streamText` + `toUIMessageStream`) — **testado só com provedor falso** | `app/api/assistant/route.ts` |
| Ajuda contextual por seção (Início, Composer, Biblioteca, Calendário, Conexões, Campanhas, Studio) | Implementado. Textos fixos no código (`HELP_TOPICS`) descrevem só o que existe; a página atual vai no pedido (`pageContext`) | `packages/domain/src/assistant` |
| Navegação assistida | Implementado. Só destinos de uma lista fechada (`ASSISTANT_DESTINATIONS`) viram link `/w/<slug>/…`; URL vinda do modelo é ignorada. Pedidos óbvios ("abrir calendário") são resolvidos **sem chamar o modelo** | `resolveNavigation`, widget `onFinish` |
| Geração de conteúdo (legenda, hashtags, CTA…) | Implementado como resposta de texto do assistente, com **Copiar** e **Usar no Composer** (rascunho local + abre `create/quick`) | `assistant-widget.tsx` |
| Widget flutuante | Botão no canto inferior direito; painel 400 px (desktop) / tela cheia (mobile); streaming, histórico, sugestões rápidas por página, "Pensando…", erros, parar, minimizar, fechar, nova conversa, apagar histórico, Esc, foco devolvido ao botão | `components/assistant/*` |
| Não cobrir controles importantes | O botão sobe automaticamente quando encostaria em botões/links/campos de barras fixas ou "sticky". Verificado em 1280, 1024, Pixel 7 e iPhone SE × 6 páginas × 2 posições de rolagem: **0 sobreposições** | `lift` no widget |

## 2. V2 — Consultas ao sistema (somente leitura)

9 ferramentas de leitura, todas com validação `zod`, escopo do workspace por RLS (cliente do usuário, nunca service role),
limites de volume e `clip` de textos:

| Ferramenta | O que lê |
|---|---|
| `get_help` | tópicos de ajuda do código |
| `navigate` | destino permitido (lista fechada) |
| `get_connections` | contas sociais, status, simuladas sinalizadas |
| `get_campaigns` | campanhas e contagens por status |
| `get_queue` | fila de publicações com motivo amigável de falha/revisão |
| `get_job_attempts` | tentativas de um job (erros resumidos) |
| `get_calendar` | agenda no fuso do workspace + conflitos de horário (`findConflicts`) |
| `get_metrics` | `publication_analytics` + somas de `social_posts` no período vs. anterior; `enough_data` exige ≥ 3 posts; o texto da ferramenta diz explicitamente que **não há causalidade** |
| `get_library` | mídias da Biblioteca |

Regras: o assistente não afirma que algo foi publicado sem `status` confirmado no banco; métricas só vêm do banco;
nenhum SQL, código ou API externa é exposto ao modelo.

## 3. V3 — Ações com confirmação

7 ferramentas de **preparo** (`prepare_*`). Elas **não gravam nada**: calculam a prévia, registram uma proposta em
`ai_actions` e devolvem `executed:false`. Quem executa é o usuário, clicando no cartão.

| Ação | Nível | Papel mínimo |
|---|---|---|
| Criar campanha (prévia de distribuição via `previewBatchAction`) | B | editor |
| Atualizar legendas em lote (mostra antes → depois) | B | editor |
| Reagendar (≤ 5 itens em rascunho) | B | editor |
| Reagendar (itens já agendados ou > 5) | C | admin |
| Pausar campanha | B | editor |
| Retomar / arquivar campanha | C | admin |
| Agendar campanha (aprovar + agendar, 10 passos com verificação) | C | admin |
| Tentar de novo jobs com falha | C | admin |
| Cancelar jobs | C | admin |

- **A** (automático): só leitura e navegação.
- **B**: botão "Confirmar" no cartão.
- **C**: digitar `CONFIRMAR` + papel admin, checado **no banco**.
- A confirmação está presa a `sha256(id | workspace | usuário | tipo | nível | parâmetros)`. Ela expira em 15 min, vale uma vez (replay devolve o resultado gravado) e é recusada para outro usuário (`not_found`). O modelo não tem ferramenta de confirmar: a confirmação só chega pela rota `POST /api/assistant/actions/[id]`, com sessão e origem verificadas.
- A execução reaproveita as server actions já existentes (mesmas regras da tela). Depois de gravar, ela **relê o banco** e devolve `verified` com o resultado real e um link "Ver na tela".
- Diagnóstico: `get_queue`/`get_job_attempts`/`get_metrics` entregam fatos. O prompt manda separar **Fato / Hipótese** e proíbe causalidade.

## 4. Modelos Groq

| Uso | Modelo | Preço tabelado no código (US$/1M tokens) |
|---|---|---|
| Padrão (`fast`) | `openai/gpt-oss-20b` | entrada 0,17 · saída 0,36 |
| Complexo (`smart`: campanha, planejamento, diagnóstico, análise, comparação, organização) | `openai/gpt-oss-120b` | entrada 0,33 · saída 0,71 |

- O roteamento é **determinístico** (`assistantTier`, por regex) e não gasta tokens.
- Antes de usar, `GET /models` (com cache de 1 h) confere se o modelo existe; se a Groq responder que não existe, a rota devolve "IA não configurada" em vez de errar no meio.
- **Não verificado**: disponibilidade real dos modelos na conta, qualidade de tool calling em português e preços atuais. Tudo depende da credencial.

## 5. Ferramentas

São 16 no total: 9 de leitura (seção 2) e 7 de preparo (seção 3).

- **Leitor (viewer)** recebe só as de leitura. O `ai_begin('agent')` aceita viewer; as outras funções de IA continuam exigindo editor.
- **Editor** recebe também as de nível B.
- **Admin/owner** recebe também as de nível C.

Limites por pedido:

| Limite | Valor |
|---|---|
| Passos | 5 |
| Saída | 1 200 tokens |
| Temperatura | 0,3 |
| `reasoningEffort` | low |
| Retry | 1 |
| Tempo limite | 50 s total / 25 s por passo / 10 s por ferramenta |

O usuário vai para a Groq apenas como hash.

## 6. Testes

| Suíte | Resultado | Natureza |
|---|---|---|
| Banco `ai-actions` (12) + `ai` (15) | 27/27 PASS | real (Postgres local com todas as migrations) |
| `pnpm test:db` completo | RLS 270/270; worker 153 pass, 5 skip | real |
| `pnpm typecheck`, `pnpm lint` | exit 0 | — |
| `pnpm test` | domínio 187 (inclui 17 do assistente), conectores 79, scripts 3 | unitário |
| Build com env de CI | exit 0 (inclui `/api/assistant` e `/api/assistant/actions/[id]`) | — |
| `pnpm test:e2e` | 82 pass, 4 skip | E2E do app |
| `assistant-simulated.cjs` | **90/90 PASS — SIMULADO** | app real + banco local + Groq falso |
| `ai-simulated.cjs` (IA anterior, regressão) | **64/64 PASS — SIMULADO** | idem |

A suíte do assistente cobre:
- rota: origem, autenticação, corpo, limites, isolamento entre workspaces, viewer sem escrita;
- fluxos B e C completos: hash errado, sem `CONFIRMAR`, expirado, replay, cancelado, de outro usuário;
- falhas do provedor (429, 500), tempo limite, cotas e concorrência;
- widget em desktop e mobile.

Detalhes em `apps/web/test-homolog/ai/README.md`.

## 7. Evidências reais

- **Groq real: BLOQUEADO.** Não há credencial segura neste ambiente. A chave colada no chat **não foi usada**, por instrução expressa. Nenhum resultado foi inventado.
- **Banco de homologação `oejdfucnvrsusdbjkfmm` (isolado, não produção)**: migration 37 aplicada em 13/12/2026. A conferência contra o banco local (que roda o arquivo da migration) deu:
  - colunas, constraints, índices, política e grants de `ai_actions` idênticos (mesmo md5);
  - 5 das 7 funções idênticas;
  - `ai_begin` e `ai_action_prepare` diferem **apenas em comentários SQL**.

  Grants conferidos:
  - `ai_action_*`: executável por `authenticated`, não por `anon`;
  - `app.ai_purge`: nem `anon` nem `authenticated`.

  `pg_cron` agendou `zellon-ai-purge` (`17 3 * * *`). O advisor de segurança não trouxe nada novo além do padrão de RPCs SECURITY DEFINER já existente.
- **Produção**: não tocada.
- Capturas (geradas localmente, fora do repositório): cartão de nível C, painel mobile, botão sobre o Composer em 1280 px.

## 8. Consumo de tokens

Tamanho dos pedidos medido no provedor falso (caracteres do JSON enviado; não é contagem do tokenizer real):

| Perfil | Ferramentas | Corpo total | Definições de ferramentas | Prompt de sistema |
|---|---|---|---|---|
| Editor/owner | 16 | 11,9–13,9 mil caracteres | 10,2 mil | 1,4 mil |
| Viewer | 9 | 5,8 mil caracteres | 4,0 mil | 1,5 mil |

Estimativa, a ~4 caracteres por token (**a confirmar com o tokenizer da Groq**): editor ≈ 3–3,5 mil tokens de entrada por chamada, dos quais ≈ 2,6 mil são ferramentas; viewer ≈ 1,5 mil.

Economia aplicada:
- navegação sem modelo;
- modelo barato por padrão;
- só as ferramentas que o papel pode usar;
- histórico compactado de forma determinística (8 mensagens inteiras + resumo dos pedidos antigos, sem chamar o modelo);
- no máximo 20 mensagens enviadas, de até 2 000 caracteres;
- saída limitada a 1 200 tokens e 5 passos;
- resultados de ferramenta truncados;
- `reasoningEffort: low`.

O consumo real (`totalUsage` de todos os passos) é gravado em `ai_requests` no `ai_finish`.

## 9. Custos (estimados — preços não verificados)

| Cenário | Estimativa |
|---|---|
| Turno só texto, 20b (≈ 3,5 mil entrada + 300 saída) | ≈ US$ 0,0007 |
| Turno com 1 ferramenta (2 chamadas) | ≈ US$ 0,0014 (20b) · ≈ US$ 0,0027 (120b) |
| Pior caso por turno (5 passos, 120b) | ≈ US$ 0,007 |

Controles, todos reaproveitados da IA anterior, em `ai_settings` e ajustáveis sem deploy:

| Controle | Valor |
|---|---|
| Pedidos por usuário | 6/min |
| Pedidos simultâneos por usuário | 2 |
| Pedidos por usuário por dia | 30 |
| Pedidos por workspace por dia | 80 |
| Pedidos por workspace por mês | 800 |
| Pedidos globais por dia | 900 |
| Orçamento global por dia | **US$ 2,00** (reserva pela estimativa, acerto pelo uso real) |

**Por que não reaproveitei `quota_reserve` / `quota_commit` / `quota_release`.** Verifiquei a compatibilidade. Essas funções tratam cotas **mensais do catálogo de planos** (publicações e uploads), movidas por gatilhos de cobrança. Elas não têm limite por minuto, concorrência, orçamento em dinheiro nem acerto por uso real. O par `ai_begin`/`ai_finish` já faz tudo isso, com bloqueio consultivo e token de finalização. Usar as duas misturaria cobrança de plano com orçamento de provedor.

## 10. Segurança e permissões

- A chave da Groq fica só no servidor (`GROQ_API_KEY`); nada no bundle do cliente.
- O endereço alternativo do provedor só é aceito em localhost e fora de produção.
- Rotas exigem sessão e mesma origem. O corpo tem limite de 64 KB e só aceita mensagens de texto `user`/`assistant`; a última precisa ser do usuário.
- Ferramentas usam o cliente com RLS do próprio usuário. O papel vem do banco (`workspace_members`), não do cliente.
- O modelo não executa nada. A execução exige confirmação humana ligada ao hash, e o nível C exige admin + `CONFIRMAR`, conferidos **no banco**.
- O modelo não tem SQL livre, execução de código, fetch arbitrário ou URL livre.
- Auditoria em `audit_logs`: `ai.action.prepared`, `ai.action.confirmed`, `ai.action.done`, `ai.action.failed`.
- Retenção:
  - propostas de ação: 30 dias;
  - registros de uso (sem conteúdo): 180 dias;
  - limpeza diária via `pg_cron`.

  O servidor **não guarda** prompts nem respostas.
- O histórico do chat fica no navegador, por usuário + workspace, por 7 dias (no máximo 30 mensagens / 200 KB). Fechar o painel ou "Apagar histórico" remove tudo; "Nova conversa" começa outra.
- A política de privacidade ganhou a seção "Inteligência artificial (Groq)". O texto está marcado como **sujeito à validação jurídica** (transferência internacional, base legal, retenção da Groq).

## 11. Arquivos

Novos:
- `supabase/migrations/20261214000037_ai_assistant_actions.sql`
- `supabase/tests/src/ai-actions.test.ts`
- `packages/domain/src/assistant/{index.ts,assistant.test.ts}`
- `apps/web/app/api/assistant/route.ts`
- `apps/web/app/api/assistant/actions/[id]/route.ts`
- `apps/web/lib/assistant/{context.ts,tools.ts,execute.ts}`
- `apps/web/lib/ai/models.ts`
- `apps/web/components/assistant/{assistant-widget.tsx,action-card.tsx}`
- `apps/web/test-homolog/ai/assistant-simulated.cjs`

Alterados:
- `apps/web/lib/ai/server.ts`
- `apps/web/lib/database.types.ts`
- `apps/web/app/w/[workspace]/layout.tsx`
- `apps/web/app/privacy/page.tsx`
- `apps/web/test-homolog/ai/{fake-groq.cjs,README.md}`
- `packages/domain/src/index.ts`
- `apps/web/package.json` (`@ai-sdk/react`)
- `pnpm-lock.yaml`

## 12. Commit final

- Código: `22aa417` — "Zellon Assistant: copiloto com ferramentas, ações confirmadas e widget flutuante".
- Este relatório vai no commit seguinte da mesma branch.

## 13. Link de homologação

- Banco: `oejdfucnvrsusdbjkfmm` com a migration 37 (seção 7).
- App (Vercel `criaflow-demo`): **não reimplantado com o assistente.** Sem `GROQ_API_KEY` o widget responde "IA não configurada", o que não valida nada. Implantar depois de cadastrar a chave.

## 14. Pendências

| # | Pendência | Quem | Bloqueia GO? |
|---|---|---|---|
| 1 | Revogar a chave Groq que foi colada no chat | você | sim |
| 2 | Cadastrar uma chave nova como segredo do ambiente (api.groq.com) e `GROQ_API_KEY` no Vercel `criaflow-demo`, sem colar no chat | você | sim |
| 3 | Rodar o roteiro real: qualidade em PT-BR, escolha correta de ferramenta, recusa de ações sem confirmação, latência, tokens reais | Claude, com a chave | sim |
| 4 | Implantar a homologação e repetir o ponta a ponta com o modelo real | Claude, com a chave | sim |
| 5 | Validação jurídica da seção Groq da política de privacidade | jurídico | sim |
| 6 | Conferir os preços atuais da Groq e ajustar `AI_MODEL_PRICES` | Claude/você | não (o orçamento limita o dano) |
| 7 | Limite de requisições da Groq. `global_daily_requests` conta **turnos**, e cada turno pode fazer até 5 chamadas. O teto de 900/dia pode passar do limite diário da conta. Quando isso acontece, o erro 429 é tratado como limite temporário, mas a experiência piora | Claude | não, mas ajustar após medir |
| 8 | Medir tokens com o tokenizer real; considerar enviar menos ferramentas por página se o custo de entrada pesar | Claude | não |
| 9 | Comentários SQL de `ai_begin`/`ai_action_prepare` na homologação diferem do arquivo (lógica idêntica) | — | não |

## 15. GO / NO-GO

**NO-GO para lançamento.**

| Dimensão | Estado |
|---|---|
| Implementação V1/V2/V3 | completa no código, integrada ao app |
| Banco, permissões, confirmação, auditoria, retenção | validados com testes reais (local) e aplicados na homologação |
| UI (desktop/mobile, acessibilidade de teclado, não cobrir controles) | validada com app real |
| Comportamento com o modelo real | **não validado (0%)** |
| Custo/latência reais | **não medidos** |
| Texto de privacidade | aguardando jurídico |

Estimativa fundamentada: **≈ 85% do trabalho total**. O código e os testes não dependentes do modelo estão prontos. Os ~15% restantes são exatamente o que mais pode surpreender: o modelo real escolher as ferramentas certas, respeitar o fluxo de confirmação na conversa e caber no orçamento. **Não declaro 100%.**

Para virar GO:
1. pendências 1 e 2 (suas);
2. pendências 3 e 4 (eu, numa sessão nova com a chave);
3. pendência 5 (jurídico).
