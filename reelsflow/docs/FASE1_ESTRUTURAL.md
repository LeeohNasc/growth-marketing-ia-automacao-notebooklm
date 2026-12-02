# Fase 1 estrutural: contas simuladas, onboarding, responsividade e acessibilidade

Branch `claude/reelsflow-fase1-estrutural`, criada a partir da `main` em `6e9e364`. **Nada foi aplicado em
produção**: sem merge, sem deploy, sem migration em produção e sem mudar variáveis da Vercel ou do Supabase.
As mudanças visuais que dependem do novo design system (cores da marca, tipografia, componentes novos)
ficaram de fora, à espera da decisão sobre a identidade CriaFlow.

## 1. Contas simuladas desligadas por padrão

**Antes:** a web e o worker ligavam o recurso sempre que `ENABLE_SIMULATED_ACCOUNTS` não fosse exatamente
`"false"`. Na produção a variável não existe, então o recurso estava ligado. O conector simulado marca o post
como "publicado" sem publicar nada.

**Agora:** uma função única, `simulatedAccountsEnabled()` (`packages/connectors/src/registry.ts`), só liga o
recurso com `true` explícito. Ela é usada na tela de contas, na ação de criar conta, no worker Node (`main.ts`)
e na Edge Function (`worker-tick/index.ts` → `edge.ts`).

**Efeito em publicações pendentes (verificado):** sem o conector simulado, um post de conta simulada falha de
forma **definitiva e clara**: código `simulated_disabled`, mensagem "Contas simuladas estão desativadas neste
ambiente. O post não foi publicado em nenhuma rede." Ele nunca fica marcado como publicado nem preso na fila.
Contas reais não são afetadas.

**Produção hoje (leitura autorizada, 02/12):** há 1 conta simulada ativa, com 0 agendamentos, 0 alvos de
campanha, 0 cards e 0 publicações. Publicações reais: 2, ambas `published`. **Quando este código for
implantado, nenhum post será afetado.** A conta simulada continua listada, marcada como teste, e o
formulário de criação some.

**Ao implantar:**
- a Edge Function `worker-tick` usa o pacote fixado por commit (`worker.bundle.js`); a mudança só vale
  depois de um novo deploy dela, com o pacote apontando para o commit desta branch;
- desenvolvimento, CI e homologação que usam contas simuladas precisam de `ENABLE_SIMULATED_ACCOUNTS=true`.
  Os roteiros de `apps/web/test-homolog/` criam contas simuladas pelo banco e precisam da variável no worker.
  Os E2E padrão (`apps/web/e2e`) não dependem dela.

### Separação entre simuladas e reais

- Selo **"Simulada · teste"** (ícone + texto + borda tracejada, nunca só cor) em fila, histórico, calendário
  (incluindo a agenda do celular), próxima publicação do Início e painel de detalhes do post
  (`components/platform-label.tsx`).
- **Analytics sem posts simulados:** a migration `20261202000020_analytics_exclude_simulated.sql` muda só a
  consulta de `publication_analytics`. Mesma assinatura, mesma segurança. Os posts de contas simuladas saem de
  todos os totais, séries e rankings e voltam contados à parte em `simulated`; a tela avisa quantos ficaram de
  fora. **Não aplicada em produção.** Foi aplicada apenas no banco local de teste.
- O checklist de primeiros passos só considera contas **reais** como "rede conectada".

## 2. Onboarding e Início

- **Primeiros passos** no Início, com 5 etapas e o progresso de cada uma, vindo dos dados reais do workspace:
  workspace, rede conectada (só contas reais), vídeo enviado, primeira publicação e resultado. Cada etapa
  pendente tem uma ação válida, inclusive quando a conexão automática não está disponível.
- Workspace totalmente novo: os 6 indicadores zerados dão lugar aos primeiros passos.
- A tela de criação do workspace mostra os mesmos passos e diz que eles continuam no Início.
- **Publicação rápida sem conta:** em vez de "Conecte uma conta em Configurações → Contas" sem link, há uma
  explicação e dois botões, "Ver contas" e "Enviar vídeos".

## 3. Responsividade

- Regra global (`globals.css`, `@layer base`, `:where`): grades de página de uma coluna nunca passam da
  largura da tela. Fica abaixo da camada de utilitários do Tailwind, então nenhum `grid-cols-*` explícito
  muda.
- `NativeSelect` com `max-w-full`; o filtro de contas do histórico tem largura fixa no celular.
- **Calendário no celular:** mês e semana viram agenda (lista por dia) abaixo de 640 px.
- Cabeçalho da landing quebra linha em 320 px.

## 4. Acessibilidade estrutural (WCAG 2.2 AA)

| Problema (auditoria) | Correção |
| --- | --- |
| `aria-label` proibido em `span` nas notificações | Texto oculto visualmente ("Lida:" / "Não lida:") |
| Nome acessível diferente do texto nos cards da biblioteca e do calendário | Nome vem do conteúdo visível, com prefixo oculto |
| 30 colunas do gráfico com alvo menor que 24 px | Colunas só de mouse; a tabela "Ver tabela" traz os mesmos números para teclado e leitor de tela |
| Checkboxes da biblioteca com 16–20 px | 24 px |
| Regiões roláveis sem foco | `tabIndex=0`, `role="region"` e rótulo em fila, histórico, campanhas, biblioteca e calendário |
| Sem `h1` em Escolher contas (erro) e na criação de workspace | `h1` nas duas |
| Contraste de sucesso e alerta no tema claro (3,8–4,4:1) | `--success #166534` e `--warning #92400e` no claro (5,1:1 ou mais, também sobre o fundo tingido) |
| Contraste do selo na cor da marca (`bg-primary/15 text-primary`, 3,7–4,1:1 no claro) | Token **provisório** `--primary-on-tint` (`#a8302a` no claro, 4,95:1 ou mais; no escuro igual a `--primary`) em selos, "Em andamento" e números de etapa. A cor da marca (`--primary`) não muda |

Texto corrigido por estar desatualizado: o rodapé do analytics citava o "App Review" da Meta; agora diz que a
integração de métricas está em desenvolvimento.

## 5. Testes executados

Local, com dados fictícios: Supabase local, app em `next start` e contas simuladas no padrão (desligadas).

| Teste | Resultado |
| --- | --- |
| Typecheck e lint (5 pacotes) | Passou |
| Unidade (`connectors` 73, `domain` 90; inclui 6 novos do registro) | 163/163 |
| Banco: RLS e funções, incluindo analytics sem simuladas e a **comparação com a função anterior** | 129/129 |
| Integração do worker, incluindo **2 novos com contas simuladas desligadas** | 128 passaram, 5 pulados (preexistentes: exigem o Supabase local configurado) |
| E2E (`apps/web/e2e`, desktop e mobile), nas condições da CI | 72/72, nenhum pulado |
| E2E de renderização do Card Editorial (fora da CI) | 33/33 |
| axe WCAG 2.2 AA + rolagem lateral, bateria completa: 29 rotas × 5 larguras (1440, 1280, 834, 390, 320) × 2 temas = 290 páginas | Antes: 50 violações e 10 páginas com rolagem. Depois: 5 violações (todas do selo da marca) e 0 páginas com rolagem |
| axe depois do token do selo: 29 rotas × 2 larguras (1440, 390) × 2 temas = 116 páginas | **0 violações**, 0 páginas com rolagem, 0 erros |
| Teclado: Tab em 5 telas × 2 temas (388 focos) | Todos com indicador visível; primeiro foco = "Pular para o conteúdo" |
| Contas simuladas no app: sem a variável / com `true` | Formulário oculto / visível; 50 selos na fila, 96 no calendário; analytics avisa 31 posts de teste fora dos números |
| Comparação visual com a main (1440 px, escuro: biblioteca, calendário, analytics, Início) | Sem regressão de layout; Início ganhou os primeiros passos e a atividade recente não vaza mais |

### Worker com contas simuladas desligadas (teste de integração)

- Publicação **já vencida** em conta simulada: vira `failed_permanent` na 1ª tentativa, com a mensagem clara e o
  código `simulated_disabled`. Não cria post simulado nem publicação externa, e outro ciclo não tenta de novo.
- Publicação **agendada para o futuro**: continua `scheduled`, sem tentativa, até o horário dela. Nesse
  horário, segue o caso anterior.

### Analytics: só o simulado sai, o real fica idêntico

Teste diferencial no mesmo banco. Num workspace com 2 contas reais e 1 simulada (vários status, atrasos,
tentativas e motivos de falha), o resultado da nova função, sem o campo `simulated`, é **idêntico** ao da
função anterior (copiada literalmente da migration 5) depois de remover só os posts simulados. Os 4 posts
simulados aparecem em `simulated`.

### Limitações

- No primeiro rodar local, a E2E deu 4 falhas ("login com Auth indisponível" e "callback da Meta 503", em
  desktop e mobile). A causa era o ambiente: o build local apontava para o Supabase local, que estava no ar, e
  esses testes pressupõem o Supabase inacessível. Com o build igual ao da CI
  (`NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:9`), os 72 passaram.
- A bateria completa de 290 páginas rodou antes do token do selo; depois dele rodou a versão de 116 páginas.
  A mudança só troca a cor do texto de três classes.
- O axe cobre só parte da WCAG; não houve teste com leitor de tela nem com usuários.

## Revisão da migration 20

| Item | Situação |
| --- | --- |
| O que faz | `create or replace` de `publication_analytics`: mesma assinatura e mesmo retorno (`jsonb`), com o campo novo `simulated` |
| Dados existentes | Nenhuma tabela nem linha é alterada; só a leitura muda |
| Segurança | Mantém `security definer`, `search_path = ''` e o teste de membro do workspace; permissões de execução iguais às de antes (só `authenticated` e `service_role`), conferidas no banco local |
| Compatibilidade | Web antiga com a função nova: ignora o campo `simulated`. Web nova com a função antiga: o aviso não aparece. Funciona em qualquer ordem de deploy |
| Desempenho | Um `left join` por chave primária. Workspace local com 10.270 publicações: 15–16 ms (antes 19–20 ms, com menos linhas somadas por excluir as simuladas) |
| Bloqueio | Só o tempo de trocar a função; sem bloqueio de tabela |
| Dependências | Nenhuma de conteúdo. Ordem: a produção tem 13 migrations e não tem a 19; um `supabase db push` aplicaria a 19 junto (e a 18 do PR #6, se já integrado). Por isso a aplicação deve ser feita migration a migration, com autorização |
| Rollback | `docs/rollback/20261202000020_down.sql` restaura a função exatamente como na migration 5. Testado no banco local nos dois sentidos (desfaz e refaz), com as permissões preservadas |
| Prova de que os dados reais não mudam | Teste diferencial (`supabase/tests/src/teams.test.ts`): resultado novo = resultado da função anterior só com os dados reais |

## Processamento de publicações reais

- `edge.ts` e `main.ts` só mudam o registro do conector **simulado**; Instagram, Facebook e Zernio são
  registrados como antes. O pacote `worker.bundle.js` muda 5 linhas, todas sobre o simulado.
- `forAccount` só ganhou um desvio para `platform === "mock"` sem o conector. Testes de unidade mostram que
  Instagram e Facebook nativos e as contas via Zernio continuam nos próprios conectores, inclusive a espera
  (sem falha) quando a Zernio não está configurada.
- Os 126 testes de integração do worker que já existiam (publicação, novas tentativas, limite de taxa,
  reconciliação, sem duplicar) passaram sem mudança.

## 6. Pendências e riscos

- **Token provisório `--primary-on-tint`**: precisa ser substituído pelo token equivalente do design system
  da nova marca, quando ela for aprovada.
- **Reenvio do e-mail de confirmação** na tela "Verifique seu e-mail": não implementado. Mexe no envio de
  e-mails do Auth em produção e pede uma decisão própria.
- **Textos de desenvolvedor na tela de Contas** ("App Review", "painel de desenvolvedores"): dependem da
  decisão sobre a conexão via Zernio.
- Testes de acessibilidade automáticos cobrem só parte da WCAG; falta o teste manual com leitor de tela.
- **Função de banco de contas simuladas:** `create_simulated_account` continua chamável pela API por um dono de
  workspace, mesmo com o recurso desligado (a variável só desliga a interface e a ação do servidor). Impacto
  baixo: o worker recusa os posts dessas contas com `simulated_disabled`, então nunca aparece um falso
  "publicado". Bloquear também no banco exigiria uma configuração no banco e uma migration própria.
- **Reconciliação (comportamento anterior a este PR):** quando a consulta à rede dá erro, o post "incerto"
  ganha nova consulta com intervalo crescente, sem limite de tentativas. Com o simulado desligado, um post
  simulado que já estivesse "incerto" ficaria nesse laço. Hoje a produção não tem nenhum post simulado.
- O calendário de 7 colunas continua com rolagem interna entre 640 e 720 px (área rolável e focável).

## Arquivos alterados

- Conectores e worker: `packages/connectors/src/registry.ts`, `registry.test.ts` (novo),
  `apps/worker/src/edge.ts`, `apps/worker/src/main.ts`, `supabase/functions/worker-tick/index.ts`,
  `worker.bundle.js` (regenerado; 5 linhas mudam).
- Banco: `supabase/migrations/20261202000020_analytics_exclude_simulated.sql` (nova),
  `supabase/tests/src/teams.test.ts`; worker: `apps/worker/test/publishing.test.ts`.
- Web: `components/platform-label.tsx` (novo), `components/job-sheet.tsx`, `components/job-status.tsx`,
  `components/ui/input.tsx`, `components/ui/badge.tsx`, `create/quick/quick-publish.tsx`,
  `app/globals.css`, `app/page.tsx`, `app/onboarding/page.tsx` e as telas de `w/[workspace]`: overview,
  accounts, accounts/connect, analytics, calendar, campaigns, campaigns/new, create/quick, history, library,
  notifications e queue.
- Configuração: `apps/web/.env.example`, `apps/worker/.env.example`.
- Documentos: este arquivo e `docs/PLANO_INTEGRACAO_BRANCHES.md`.
