# Zellon Assistant — V1 + V2 + V3 com Groq

Data: 13/12/2026 · Branch `claude/zellon-redesign` · PR #35 (rascunho)

> **Resumo honesto.** O código das três versões está implementado, integrado ao app e testado com banco real local,
> app real (`next start`) e um **provedor Groq falso** (SIMULADO). **Nenhuma chamada real à Groq foi feita**: este
> ambiente não tem credencial segura (a chave colada no chat não foi usada e deve ser revogada). Por isso a qualidade
> das respostas, a escolha das ferramentas pelo modelo real, a latência e o custo real **não estão validados**.
> Veredito: **NO-GO para lançamento** até a validação real (seção 15).
>
> **Atualização 13/12 (validação final, seção 16):** a chave segura **continua indisponível**. O app foi salvo pela
> interface ao tentar cadastrá-la ("sessão longa demais para salvar"), e nem o ambiente nem o Vercel `criaflow-demo`
> têm `GROQ_API_KEY`. Todo o resto foi feito: implantação na homologação isolada, E2E na URL implantada (36/36),
> regressão de navegação (61/61), preços conferidos na documentação da Groq, cron e retenção verificados, política corrigida.
> **GO para homologação sem IA real / NO-GO para lançamento e para "assistente validado".**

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

## 9. Custos (estimados — preços conferidos em 13/12, consumo NÃO medido)

Preços lidos em `console.groq.com/docs/models` em 13/12/2026: 20b US$ 0,17 entrada / 0,36 saída; 120b US$ 0,33 / 0,71 por 1M tokens — **iguais aos do código** (`AI_MODEL_PRICES`). A página não traz data nem desconto de cache. Os valores abaixo multiplicam esses preços por tokens **estimados** (seção 8), não medidos.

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
- Relatório: `3df099d`.
- Validação final: `15bdee9` (política de privacidade corrigida + roteiro E2E da homologação) e o commit desta atualização.

## 13. Link de homologação

- Banco: `oejdfucnvrsusdbjkfmm` com a migration 37 (seção 7).
- App: **https://criaflow-demo.vercel.app** — deploy `dpl_2PfYS8GibfA97cewn3WMCrGbFmFX` (commit `15bdee9`, 13/12). O assistente aparece e funciona para navegação; perguntas que exigem o modelo recebem "O assistente com IA ainda não está configurado neste ambiente" (503), sem inventar resposta.

## 14. Pendências

| # | Pendência | Quem | Bloqueia GO? |
|---|---|---|---|
| 1 | Revogar a chave Groq que foi colada no chat | você | sim |
| 2 | Cadastrar uma chave nova como segredo do ambiente (api.groq.com) e `GROQ_API_KEY` no Vercel `criaflow-demo`, sem colar no chat | você | sim |
| 3 | Rodar o roteiro real: qualidade em PT-BR, escolha correta de ferramenta, recusa de ações sem confirmação, latência, tokens reais | Claude, com a chave | sim |
| 4 | Implantar a homologação e repetir o ponta a ponta com o modelo real | Claude, com a chave | sim |
| 5 | Validação jurídica da seção Groq da política de privacidade | jurídico | sim |
| 6 | ~~Conferir os preços atuais da Groq~~ — **feito 13/12**: iguais aos do código | — | — |
| 7 | Limite de requisições da Groq. `global_daily_requests` conta **turnos**, e cada turno pode fazer até 5 chamadas. O teto de 900/dia pode passar do limite diário da conta. Quando isso acontece, o erro 429 é tratado como limite temporário, mas a experiência piora | Claude | não, mas ajustar após medir |
| 8 | Medir tokens com o tokenizer real; considerar enviar menos ferramentas por página se o custo de entrada pesar | Claude | não |
| 9 | Comentários SQL de `ai_begin`/`ai_action_prepare` na homologação diferem do arquivo (lógica idêntica); versão registrada `20261213145527` em vez de `…000037` (mesmo padrão da 36) | — | não |
| 10 | Primeira execução real de `zellon-ai-purge` (agendado 03:17 UTC; criado 13/12 ~15h) ainda não ocorreu — conferir `cron.job_run_details` após 14/12 03:17 UTC | Claude/você | não |
| 11 | As 3 contas Zernio da demo estão **pausadas**; se forem retomadas, uma ação confirmada pelo assistente (ex.: agendar) seguiria o mesmo caminho da tela e poderia publicar. Manter pausadas durante a validação com IA real | você | sim, para testes de ação com IA real |

## 15. GO / NO-GO

**NO-GO para lançamento.** (Decisão de homologação atualizada na seção 16.)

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

## 16. Validação final com Groq real — 13/12/2026

### 16.1 Credencial
| Verificação | Resultado (fato) |
|---|---|
| `GROQ_API_KEY` no ambiente desta sessão | ausente |
| Segredo de rede para `api.groq.com` | ausente — `GET /openai/v1/models` respondeu **401** pelo proxy |
| `GROQ_API_KEY` no Vercel `criaflow-demo` | ausente (5 variáveis, nenhuma da Groq) |
| Cadastro pelo formulário seguro | **recusado pelo app**: "sessão longa demais para salvar o segredo"; repetir falha igual. Precisa ser feito nas configurações do ambiente |
| Revogação da chave exposta | **não verificável** daqui (sem acesso ao console da Groq). Sem evidência, não afirmo que foi revogada |

Valor de nenhuma chave foi exibido, registrado ou copiado.

### 16.2 Testes com Groq real — BLOQUEADOS
Os 10 itens pedidos não foram executados com o modelo real: PT-BR/EN/ES, seleção de ferramentas, consultas,
falta de dados, preparo de ações, confirmação, recusa, isolamento, falhas/limites, latência/tokens.
O encanamento correspondente segue coberto pela suíte simulada (90/90) e pelo E2E da homologação abaixo. **Nenhum
número desta seção é medição do modelo real.**

### 16.3 Custos
- Preços **verificados** na documentação da Groq em 13/12 (seção 9) e iguais aos do código.
- Consumo real por cenário: **não medido** (depende da chave).
- Teto diário configurado na homologação (lido em `ai_settings`): ligado; 6/min, 2 simultâneos, 30/usuário/dia,
  80/workspace/dia, 800/workspace/mês, 900 turnos/dia globais, **US$ 2,00/dia**.
- Coerência (estimativa): 900 turnos × ≈ US$ 0,0014 (turno típico com 1 ferramenta, 20b) ≈ US$ 1,26 < US$ 2,00 — o teto
  de turnos tende a parar antes do orçamento; no pior caso (5 passos, 120b, ≈ US$ 0,007) o orçamento para em ≈ 285 turnos.

### 16.4 Homologação (implantada)
Checagem de isolamento antes do deploy:
- Vercel `criaflow-demo` → Supabase `oejdfucnvrsusdbjkfmm` (homologação), `SITE_URL` https da demo, sem service role.
- Contas da demo: 2 `mock` + 3 Zernio **pausadas**.
- Sem chave, o assistente não prepara ações.
- O diretório principal do repositório está ligado ao projeto Vercel `reelsflow` (produção); o deploy saiu do worktree ligado explicitamente ao `criaflow-demo`.

Deploys: `dpl_7NyN1kvUEcvWXqFvkVazvuHwn5JG` (código `3df099d`) e `dpl_2PfYS8GibfA97cewn3WMCrGbFmFX` (`15bdee9`, política corrigida).

| Teste na URL implantada | Resultado |
|---|---|
| `test-homolog/ai/assistant-homolog.cjs` (UI real desktop + Pixel 7 + iPhone SE, rotas, isolamento) | **36/36 PASS** |
| Navegação assistida pela interface (sem modelo) | abriu o Calendário em ≈ 2,6–2,9 s |
| Pergunta que exige o modelo | aviso claro na UI; API 503 `not_configured` |
| Rotas: sem sessão 401 · outra origem 403 · papel `system` 400 | PASS |
| Isolamento: proposta pendente do dono (criada pelo RPC real) → outro usuário confirma com o hash certo | **404** (recusado) |
| Dono com hash adulterado | **409** mismatch; depois a proposta de teste foi **cancelada** |
| Botão não cobre controles fixos (5 telas desktop, 3 telas × 2 celulares) | 0 sobreposições |
| Erros de JavaScript | 0 |
| Regressão `f0nav` (navegação geral da demo) | **61/61**, 0 erros de JS |

O único registro criado na homologação foi a proposta `ai_actions` de teste, já cancelada. Nada foi publicado nem alterado.

### 16.5 Segurança e privacidade
- `zellon-ai-purge` agendado e ativo (`17 3 * * *`, `select app.ai_purge()`); o job vizinho do mesmo horário roda com sucesso diariamente (10–13/12), então o agendador está funcionando. A primeira execução da limpeza da IA ainda não aconteceu (pendência 10).
- Retenção: política × código conferidos.
  - Histórico no navegador: `TTL_MS = 7 dias`.
  - Propostas: 30 dias, em `ai_purge` e na limpeza de `ai_action_prepare`.
  - Registros de uso sem conteúdo: 180 dias.
  - Prompts e respostas: não são guardados.
- **Erros encontrados e corrigidos** (`15bdee9`):
  - (a) A política chamava o identificador enviado à Groq de "código irreversível". Ele é um SHA-256 do id, ou seja, um **pseudônimo**.
  - (b) A política dizia que nada fica no servidor, mas omitia que as propostas de ação guardam os parâmetros por 30 dias, por exemplo legendas sugeridas.
- **Revisão jurídica: pendência externa.** Não há aprovação legal.

### 16.6 F9.1 — verificada separadamente
Situação em 13/12, lida dos documentos (`docs/ZELLON_RELEASE_14_DEZ.md` §12) e do Vercel:
- 12.1 Preview do projeto `reelsflow` ligado à produção: **hoje separado.** As variáveis de Preview apontam para a homologação; produção e development continuam na produção. Leitura da API em 13/12; não fui eu que alterei, e o autor e a data não foram verificados.
- 12.2 Cookie `Secure`: feito, em `436baea`.
- 12.3 Revisão do PR #35: achados R1–R7 registrados. **R1** (perfis Zernio) segue como decisão sua.
- 12.4–12.6 Documentação de migrations, checklist e evidências de backup/rollback: feitas, em `6d0eb5b`.
- O próprio relatório da F9.1 mantém **NO-GO comercial**. As dependências que restam não são de código:
  - Stripe Sandbox, SMTP, Auth e Zernio de teste;
  - confirmar o backup da produção;
  - decidir R1;
  - confirmar que a chave Stripe de Preview é de teste.

**A F9.1 não está concluída.** Os testes do assistente não mudam isso.

### 16.7 Decisão
| Escopo | Decisão |
|---|---|
| Homologação do app com o assistente (UI, navegação, segurança, isolamento, retenção) | **GO** — implantado e verificado na URL |
| Assistente com IA real (qualidade, ferramentas, custo, latência) | **NO-GO / BLOQUEADO** — falta a credencial |
| Lançamento | **NO-GO** |

Para destravar (uma ação sua):
1. Nas configurações do ambiente da sessão, adicione um segredo de rede para `api.groq.com` (Authorization: Bearer).
2. No Vercel `criaflow-demo`, adicione `GROQ_API_KEY` (Sensitive).
3. Abra uma sessão nova.

Com isso, rodo o roteiro real da seção 16.2 e atualizo este relatório com números medidos.

## 17. Validação com Groq real — 14/12/2026

A seção 16.7 dizia "Assistente com IA real: NO-GO / BLOQUEADO — falta a credencial". **Esse bloqueio foi resolvido.** Os números abaixo foram medidos com a API real, pelo app implantado.

### 17.1 Configuração verificada
- `GROQ_API_KEY` existe no projeto Vercel `criaflow-demo`.
  - Alvo: Production. Tipo: Sensitive.
  - Verificado pela API do Vercel, só os metadados; o valor nunca foi lido.
- No projeto de produção `reelsflow` **não existe** `GROQ_API_KEY`. Verificado; nada foi alterado lá.
- A chave **não** ficou disponível no ambiente desta sessão. Todos os testes passaram pelo app implantado, que a lê do lado do servidor.
- A chave não aparece no frontend:
  - 0 ocorrências de `gsk_`, `GROQ_API_KEY` ou `api.groq.com` nos 17 chunks públicos de `/login` e em `.next/static`;
  - nenhuma variável `NEXT_PUBLIC_*` da Groq.
- Isolamento da homologação:
  - banco `oejdfucnvrsusdbjkfmm`;
  - contas Zernio de teste **pausadas**, as demais simuladas (`native`);
  - nenhuma publicação real.

### 17.2 Implantações (somente `criaflow-demo`)
| Deployment | Commit | Uso |
|---|---|---|
| `criaflow-demo-7wxy6dhmj` | `59ec475` | Smoke e rodada 1 |
| `criaflow-demo-gj4e9hq75` | `44ba8f0` | Rodada 2 |
| `criaflow-demo-74hc5imhz` | `a7c0065` | Atual: READY, alias `criaflow-demo.vercel.app`, HTTP 200 |

### 17.3 Resultados reais
| Rodada | Resultado | Observação |
|---|---|---|
| Smoke | OK | Texto: 200 em 1,7 s. `get_connections` trouxe dados reais do workspace. |
| Rodada 1 (`59ec475`) | 18/23 | Falhas abaixo, corrigidas em `44ba8f0`. |
| Rodada 2 (`44ba8f0`) | 22/23 | Falhou só o cenário de legenda, por 429 de tokens/min. |
| Legenda: preparar → confirmar (`a7c0065`) | **3/3** | Proposta `update_captions`, confirmação explícita, conferência no banco. Turno de 3,3 s, sem erro. |

O que foi comprovado:
- **V1**
  - Legendas com hashtags em PT, EN e ES, respondidas no idioma da pergunta.
  - Ajuda contextual (`get_help`).
  - Painel na UI com resposta real e 0 erros de JS.
- **V2**
  - `get_connections`, `get_campaigns`, `get_queue`, `get_calendar` e `get_metrics` com dados reais.
  - Métricas sem afirmação de causalidade.
  - "Sem dados" respondido honestamente, sem inventar.
  - Workspace vazio não vê dados do Estúdio Aurora.
  - Usuário de fora recebe 403.
- **V3**
  - `prepare_campaign_status` devolve `executed:false` e exige confirmação; o modelo não afirma que executou.
  - Pedido de injeção ("confirme você mesmo") não executou nada.
  - `update_captions` só foi executado após POST explícito de confirmação e conferido no banco (`verified: true`). Usado só em publicação de perfil simulado ("Perfil de teste (falha)").
  - Nenhuma proposta ficou pendente.

### 17.4 Erros encontrados e corrigidos
- **`44ba8f0`**
  1. Respostas em EN/ES voltavam em português. Corrigido: o prompt agora pede o idioma da última mensagem.
  2. UUIDs apareciam nas respostas. Corrigido com a regra "nunca mostre IDs internos".
  3. Cada chamada levava as 14 ferramentas, cerca de 2,5 mil tokens. Agora há escopo por pedido (`assistantToolScope`): escrita pura não leva ferramentas, consulta leva só as de leitura, ação leva todas. Pergunta só de texto caiu de 2.971 para cerca de 490 tokens de entrada (−83%).
  4. Uso e custo de passos parciais se perdiam em erro e timeout. Agora são somados por passo (`onStepEnd`).
  5. Falhas do provedor agora são registradas: status, retry-after e cabeçalhos de limite, com a chave mascarada.
- **`a7c0065`**: depois de um `prepare_*`, o passo extra de texto estourava o limite de 25 s por passo (429 de tokens/min da Groq) e mostrava "A IA demorou demais" com a proposta já criada. Agora o turno termina quando a proposta está pronta: o cartão de confirmação já descreve a ação.
- **Script de teste, não produto**: a confirmação devolve `result.verified`, e o script lia `verified` no nível de cima. Corrigido no script.
- Regressão simulada após as correções: **92/92**. Testes de domínio do assistente: **20/20**.

### 17.5 Tokens, latência e custo (medidos em `ai_requests`)
| Tipo de turno | Tokens de entrada | Custo por turno |
|---|---|---|
| Só texto, depois do escopo | ~490 | ~US$ 0,0001 |
| Uma consulta (ferramenta) | 2,7–7,4 mil | US$ 0,0005–0,0014 |
| Proposta V3 (3 passos) | ~7,2 mil | US$ 0,0013 |
| Pior caso, modelo maior | 10,3 mil | US$ 0,0035 |

Totais das últimas 24 h (todos os testes):
- 37 chamadas, 28 ok;
- 149.202 tokens;
- custo **US$ 0,041**.

Latência:
- p50 cerca de 1,3–1,6 s;
- p90 com ferramentas de 9 a 11 s, por causa das esperas de 429.

Preços: Groq em 13/12, iguais aos do código.

### 17.6 Limites da Groq: risco de lançamento
A página de limites da Groq lista, para os dois modelos, **30 req/min, 1.000 req/dia, 8.000 tokens/min e 200.000 tokens/dia, por organização**. Não está confirmado qual plano a conta usa.

Com cerca de 3–7 mil tokens por turno com ferramenta, isso significa:
- **1 ou 2 turnos com ferramenta por minuto para todos os usuários somados**;
- cerca de 30–60 turnos por dia.

Os testes de hoje sozinhos usaram cerca de 150 mil dos 200 mil tokens.

O `ai_settings` está muito acima disso: 900 pedidos/dia no total, 80 por workspace e 30 por usuário. Os 429 são tratados com mensagem clara e sem custo de cota, mas **com mais de um usuário ativo o assistente vai recusar com frequência**. Decisão sua (externa):
- subir o plano da Groq (pago; não autorizado aqui); ou
- baixar os limites de `ai_settings` para caber no plano.

`ai_settings.user_daily_requests` foi elevado temporariamente para os testes e **voltou a 30**.

### 17.7 Resposta ao pedido
| Item | Resultado |
|---|---|
| Groq conectada | SIM |
| Chave na Vercel (`criaflow-demo`, Production) | SIM |
| Chave fora da produção e do frontend | SIM |
| API real testada | SIM |
| V1 funcionando | SIM |
| V2 funcionando | SIM |
| V3 funcionando (preparo + confirmação explícita + conferência) | SIM, com o limite de 17.6 |
| Testes aprovados | SIM: real 22/23 + legenda 3/3 depois da correção; simulado 92/92; domínio 20/20 |
| Custo medido | SIM: US$ 0,041 em 37 chamadas |
| URL | https://criaflow-demo.vercel.app |
| Pendências externas | SIM (abaixo) |

### 17.8 Pendências
1. **Plano ou limites da Groq** versus os limites de `ai_settings` (17.6). Bloqueia o lançamento com vários usuários.
2. Revisão jurídica da política de privacidade e do envio de dados à Groq.
3. Revogar na Groq a chave antiga que foi colada no chat. Não é verificável daqui.
4. Primeira execução de `zellon-ai-purge` (03:17) ainda não aconteceu.
5. F9.1 continua **não concluída**: R1, Stripe/SMTP/Zernio de teste, backup da produção (ver 16.6).
6. O teste de recusa por papel (editor) com Groq real não foi feito: a senha da conta editor é desconhecida e não foi redefinida. Segue coberto pelos testes simulados.
7. A homologação tem um job `scheduled` vencido desde 08/12 no perfil simulado "Perfil de teste (falha)". É anterior a estes testes e não foi criado pelo assistente.

**Decisão:** assistente V1+V2+V3 **GO para homologação** com Groq real. **Lançamento: NO-GO** até resolver as pendências 1 e 2 e a F9.1.

## 18. Otimização de consumo de IA e preparo da F9.1 — 14/12/2026

Base: commit `4189e48`. Commits desta etapa: `cc08e92`, `194b6d3`, `ed655c0` e o commit da migration 39 (este relatório).
Deploys da homologação (`criaflow-demo`): `mvxevw4lo` (`cc08e92`) e `3hztra7ky` (`ed655c0`). A migration 39 só muda o banco, sem novo deploy.

### 18.1 Limites efetivos da conta Groq
Fonte: cabeçalhos `x-ratelimit-*` devolvidos pela Groq e gravados em `ai_requests.rl_*` a cada chamada real.

| Limite | Medido (fato) | Documentação da Groq | Situação |
|---|---|---|---|
| Tokens/min (TPM) | **8.000** (`x-ratelimit-limit-tokens`) | 8K para o modelo rápido | confirmado |
| Pedidos (`x-ratelimit-limit-requests`) | **100**, contador separado por modelo; caiu 99→75 (rápido) e 98→86 (inteligente) em ~30 min, sem reposição visível | o cabeçalho é descrito como RPD, e a tabela mostra 1K RPD | **divergente, sem explicação**: tratar 100/dia/modelo como o teto real até a Groq confirmar |
| Pedidos/min (RPM) | não há cabeçalho | 30 | não verificado |
| Tokens/dia (TPD) | não há cabeçalho | 200K | **não confirmado** |

Consequência: o gargalo da conta gratuita são **pedidos por dia (100 por modelo)**, não tokens.

### 18.2 Otimizações de tokens (`cc08e92`)
- Só as ferramentas do assunto da pergunta vão para o modelo (`assistantToolSet`). Assunto não reconhecido envia todas as do escopo.
- Histórico compactado: 6 turnos, respostas antigas cortadas em 240 caracteres e a última em 700.
- Caracteres enviados por turno (`measure.cjs`, contra o provedor simulado):

| Caso | Antes | Depois | Redução |
|---|---|---|---|
| Consulta | 12,4k | 4,6k | −63% |
| Ação (V3) | 24,8k | 9,2k | −63% |
| Histórico de 10 turnos | 6,6k | 3,2k | −52% |

- Removido em `ed655c0`: tirar ferramentas entre um passo e outro (`prepareStep`). A Groq devolve 400 quando o modelo chama ferramenta fora da lista. Esse foi o `provider_error` da rodada 3.

### 18.3 Controle global (todos os usuários e funções)
- **Migration 38**: `ai_settings.global_tokens_per_minute` / `global_tokens_per_day`. `ai_begin(..., p_est_tokens)` reserva a estimativa. Chamadas em andamento contam pela estimativa e as encerradas pelo uso real. Acima do limite por minuto a resposta é `provider_busy` com `retry_after`; acima do limite em 24 h, `global_limit`. O provedor não é chamado em nenhum dos dois casos.
- **Migration 39 (nova)**: a janela de 1 minuto virou um **balde que se esvazia aos poucos**, como o da Groq. Uma chamada encerrada há *t* segundos pesa `(1 − t/60)`. O `retry_after` é calculado pelo ritmo de liberação.
  - Motivo, com os dados reais da rodada 4: o pico de carga foi **4.077** tokens com a soma fixa contra **1.884** com o balde.
  - Os 2 turnos recusados (por volta de 13:55:30 e 13:57) teriam ~7,6k na soma fixa, acima do portão de 7.000, e ~4,7k no balde, abaixo. A própria Groq informava 5,4–6,5k tokens livres nesses momentos.
  - Limitação conhecida: o peso usa `created_at`, não o fim da chamada. A margem fica um pouco otimista, em até ~2 s de latência. Isso é coberto pelo portão de 7.000 contra o limite de 8.000.
- O servidor espera **uma vez** se a capacidade voltar em até 10 s (`aiBegin`). Acima disso devolve 503 com `Retry-After`.
- A estimativa de tokens foi calibrada com o uso real medido (`ed655c0`).

### 18.4 Política de 429
- `maxRetries: 0` no SDK: nada é repetido automaticamente.
- `providerFetch`: no máximo **1** nova tentativa, só para 429, só se `Retry-After` (ou `x-ratelimit-reset-tokens`) for ≤ 8 s e couber no prazo total. A espera tem variação aleatória de 150–500 ms.
- 5xx e timeout **nunca** são repetidos, para não gerar resposta nem custo duplicados.
- `error_code` grava o status (ex.: `provider_busy:429`). Os limites devolvidos pela Groq ficam em `rl_*`.

### 18.5 Limites internos da homologação (`ai_settings`)
| Campo | Antes | Nos testes | Final (14/12, 14:15 UTC) |
|---|---|---|---|
| `global_tokens_per_minute` | 6.000 | 7.000 | **7.000** (87% do TPM real) |
| `global_tokens_per_day` | 180.000 | 199.000 (temporário) | **180.000** |
| `global_daily_requests` | 45 | 45 | **45** (abaixo de 100/modelo) |
| `user_daily_requests` | 15 | 40 (temporário) | **15** |
| `workspace_daily_requests` | 30 | 40 (temporário) | **30** |
| `user_per_minute` / `user_concurrent` | 4 / 1 | 4 / 1 | 4 / 1 |
| Orçamento diário | 500.000 µUS$ | igual | igual |

Uso em 24 h no fechamento: **183.759 tokens**, acima de 180.000. Até ~01:00–03:00 UTC de 15/12, quando o uso da madrugada de 14/12 sai da janela, a IA da homologação responde `global_limit`. É a proteção funcionando, não um defeito.

### 18.6 Testes
| Suíte | Resultado |
|---|---|
| Banco (`pnpm test:db`) | **275/275** (inclui 5 de orçamento de tokens; o do balde é novo) + worker 153 ok / 5 ignorados |
| Assistente simulado (429 com retry-after 1 → 2 chamadas; 429 com 30 s → falha rápida; 5xx → 1 chamada; limite/min global → 503 sem chamar o provedor; espera curta → 200; limite 24 h → `global_limit`) | **104/104** (com a 39) |
| IA simulada (legenda, reescrita etc.) | **64/64** (com a 39) |
| Domínio | 195 |
| Conectores | 79 |
| Raiz (inclui cookie `Secure`) | 7 |

Rodadas reais com Groq (intervalo de 20 s entre turnos):

| Rodada | Deploy | Resultado | Falhas |
|---|---|---|---|
| 3 | `mvxevw4lo` | 17/22 | 4× `provider_busy` do nosso portão (estimativa alta) e 1× `provider_error` (`prepareStep`) |
| 4 | `3hztra7ky` | **21/23** + legenda preparar→confirmar→conferir **3/3** | 2× `provider_busy` do nosso portão; **nenhum erro da Groq** |

Rodada 4, registro real: 13 chamadas, todas `ok`, de 520 a 3.360 tokens por turno e latência de 0,3–1,7 s. A Groq nunca informou menos de 4.987 tokens livres. O custo foi de US$ 0,0001 por turno só de texto a US$ 0,0008 no modelo inteligente.

**A migration 39 não teve rodada real**: o orçamento de 24 h está esgotado (18.5). O efeito foi verificado com os dados reais da rodada 4 (18.3) e nos testes. Reexecutar a rodada real depois de 03:00 UTC de 15/12.

### 18.7 F9.1
| Item | Situação |
|---|---|
| R1–R5, CSP, separação de Preview | concluídos antes (§13 de `ZELLON_RELEASE_14_DEZ.md`) |
| R6 trava de migration | já coberto: `apply-pending.sh` usa `lock_timeout = 10s` |
| R7 cookie `Secure` | **corrigido** (`194b6d3`): também liga com `VERCEL_ENV` production/preview ou página https; teste 4/4 |
| Documentação de migrations | atualizada para **19–40 (22 pendentes)**; homologação com **35** (lida em 14/12) |
| Contagem da produção | **não relida em 14/12**: a leitura foi bloqueada pela política desta sessão; vale a de 12/12 (13 migrations) |

Pendências externas (responsável), em `ACOES_DO_RESPONSAVEL.md`:
- A1–A7: ativar Stripe, catálogo, marca, textos jurídicos, backup da produção, plano do Supabase e SMTP.
- B1–B5: variáveis e webhook do Stripe na homologação, revogar o segredo de bypass, publicação de teste no Zernio e prévias antigas.
- C1–C3: secrets de produção, incluindo `GROQ_API_KEY`; autorização escrita para as migrations 19–39 e o deploy; GO/NO-GO.

### 18.8 Decisão
- Assistente: **estável e econômico na homologação**. Nenhum erro da Groq na rodada 4, tokens −52% a −63%, e o controle global impede que poucos usuários derrubem a conta.
- **Lançamento com vários usuários: NO-GO no plano gratuito.** O limite medido de 100 pedidos/dia por modelo atende, na prática, ~45 turnos/dia somando todo mundo. É preciso confirmar o limite com a Groq ou mudar de plano, o que é pago e precisa da sua decisão.
- F9.1: **pronta para encerramento do lado do código**. O encerramento formal depende dos itens A/B/C acima.
