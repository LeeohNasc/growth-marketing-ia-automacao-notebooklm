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

Texto corrigido por estar desatualizado: o rodapé do analytics citava o "App Review" da Meta; agora diz que a
integração de métricas está em desenvolvimento.

## 5. Testes executados

Local, com dados fictícios: Supabase local, app em `next start` e contas simuladas no padrão (desligadas).

| Teste | Resultado |
| --- | --- |
| Typecheck e lint (5 pacotes) | Passou |
| Unidade (`connectors` 71, `domain` 90; inclui 4 novos do registro) | 161/161 |
| Banco (RLS e funções; inclui analytics sem simuladas) | 128/128 |
| Integração do worker | 126 passaram, 5 pulados (preexistentes: exigem o Supabase local configurado) |
| axe WCAG 2.2 AA + rolagem lateral: 29 rotas × 5 larguras (1440, 1280, 834, 390, 320) × 2 temas = 290 páginas | Ver seção 6 |
| Teclado: Tab em 5 telas × 2 temas (388 focos) | Todos com indicador visível; primeiro foco = "Pular para o conteúdo" |
| Contas simuladas: sem a variável / com `true` | Formulário oculto / visível; 50 selos na fila, 96 no calendário; analytics avisa 31 posts de teste fora dos números |

## 6. Pendências e riscos

- **Contraste do selo padrão** (`bg-primary/15 text-primary`, 4,06:1 no tema claro, em Configurações). Usa a
  cor da marca; a correção fica para o design system, depois da decisão sobre a CriaFlow.
- **Reenvio do e-mail de confirmação** na tela "Verifique seu e-mail": não implementado. Mexe no envio de
  e-mails do Auth em produção e pede uma decisão própria.
- **Textos de desenvolvedor na tela de Contas** ("App Review", "painel de desenvolvedores"): dependem da
  decisão sobre a conexão via Zernio.
- Testes de acessibilidade automáticos cobrem só parte da WCAG; falta o teste manual com leitor de tela.
- O calendário de 7 colunas continua com rolagem interna entre 640 e 720 px (área rolável e focável).

## Arquivos alterados

- Conectores e worker: `packages/connectors/src/registry.ts`, `registry.test.ts` (novo),
  `apps/worker/src/edge.ts`, `apps/worker/src/main.ts`, `supabase/functions/worker-tick/index.ts`,
  `worker.bundle.js` (regenerado; 5 linhas mudam).
- Banco: `supabase/migrations/20261202000020_analytics_exclude_simulated.sql` (nova),
  `supabase/tests/src/teams.test.ts`.
- Web: `components/platform-label.tsx` (novo), `components/job-sheet.tsx`, `components/ui/input.tsx`,
  `app/globals.css`, `app/page.tsx`, `app/onboarding/page.tsx` e as telas de `w/[workspace]`: overview,
  accounts, accounts/connect, analytics, calendar, campaigns, campaigns/new, create/quick, history, library,
  notifications e queue.
- Configuração: `apps/web/.env.example`, `apps/worker/.env.example`.
- Documentos: este arquivo e `docs/PLANO_INTEGRACAO_BRANCHES.md`.
