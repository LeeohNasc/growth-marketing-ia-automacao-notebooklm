# CriaFlow Signature System

> **Substituído na identidade visual por [CLEAN_PREMIUM.md](CLEAN_PREMIUM.md).** Paleta (seções 1 e 3) e tipografia (seção 2) abaixo são históricas: a Instrument Serif foi removida e os tokens agora são os da Clean Premium. Continuam válidos a estrutura (Central de Comando, paleta de comandos, landing em seções), o movimento (seção 4) e a correção do harness de testes.

Branch: `claude/criaflow-signature`, criada sobre `claude/criaflow-ux-redesign` (PR #25).
Só interface e testes. **Nenhuma migration, segredo, Stripe, Zernio ou dado de produção foi alterado.**

## 1. Decisão de identidade

**Fato:** o repositório não tinha manual de marca. O PRD (`docs/PRD.md`, linha 87) registra só uma direção:
"grafite + vermelho/coral". O PR da marca (#24) trocou apenas os textos para "CriaFlow".

**Decisão:** adotar a paleta proposta pelo dono do produto como identidade Signature. O grafite do PRD continua presente
(Obsidian/Graphite). O coral sai, e por motivo técnico, além do estético: no redesign anterior ele já tinha sido
retirado de foco e de dados porque se confundia com erro.

**Reversível:** a troca vive só nos tokens de `apps/web/app/globals.css`. Voltar ao coral significa editar cerca de 6 variáveis.

| Papel | Escuro (padrão) | Claro | Observação |
|---|---|---|---|
| Fundo | Obsidian `#0b0e14` | Ivory clareado `#f5f3ef` | |
| Superfície elevada | Graphite `#171d29` (popover), `#11151d` (card) | `#fdfcfa` | |
| Texto | Ivory `#e8e5df` | Obsidian `#0b0e14` | |
| Ação (primária, foco, dado principal) | Iris `#8295e8` | Iris escurecido `#4257c4` | Iris original sobre claro = 2,4:1, reprovado |
| Marca/editorial | Champagne `#b7a18a` | Champagne escurecido `#7a6450` | Champagne original sobre claro = 2,4:1; no claro, só decorativo (`brand-soft`) |
| Erro / sucesso / aviso / info | `#f07167` / `#5cc794` / `#e5b45a` / `#7fb2f2` | `#b42318` / `#17663a` / `#8a4b0b` / `#1f5fbf` | |

Os pares de contraste são verificados por `node scripts/ux/contraste.mjs`: 40 de 40 passam (texto ≥ 4,5:1; foco e gráficos ≥ 3:1).

## 2. Tipografia

- **Inter Variable** (OFL, já hospedada localmente): toda a interface.
- **Instrument Serif** (OFL; licença em `public/fonts/LICENSE-instrument-serif.txt`): complemento editorial, usado **só** em títulos
  de destaque (saudação da Central de Comando e títulos da landing), pela classe `text-editorial`. São 2 arquivos woff2
  (regular e itálico, cerca de 21 KB cada), sem requisição a terceiros.
  - **Justificativa:** dá o tom "editorial" sem custo de legibilidade, porque nunca é usada em texto corrido nem em controles.

## 3. Marca

`components/logo.tsx` e `app/icon.svg`: bloco que inverte com o tema, com um "C" aberto que conduz a um ponto iris
(a ideia que flui até a publicação). O ponto usa a cor de ação.

## 4. Movimento

- Tokens `--duration-fast` (120 ms), `--duration-base` (200 ms), `--duration-slow` (320 ms) e `--ease-out`.
- Utilitário `animate-rise`: entrada curta de conteúdo, deslocamento de 6 px.
- `prefers-reduced-motion` zera animações e transições.

## 5. O que foi implementado

| Experiência | Situação |
|---|---|
| Fundações (tokens claro/escuro, fontes, marca, movimento, contraste) | Implementado |
| **Paleta de comandos** (Ctrl/⌘ K, botão "Buscar" no cabeçalho) | Implementado. Leva a todas as telas reais e alterna o tema. Padrão combobox + listbox (ARIA 1.2). Não executa ação destrutiva nem publica nada |
| **Central de Comando** (Visão geral) | Implementado com dados reais. Saudação editorial; "Precisa de atenção" com ações prioritárias (processador sem sinal, publicações com problema, reconexão, autorização vencendo em 7 dias, fila pausada, contas pausadas) e estado "Tudo em ordem"; Agenda com as próximas 5; Publicado recentemente com "Ver na rede"; contas com avatar, @ e situação; desempenho; atividade |
| **Landing** em 11 seções, na ordem pedida | Implementado. A demonstração usa **capturas da interface real** (workspace de exemplo, dados fictícios, aviso explícito). Integrações com a situação real de cada uma. Planos sem preço. Sem depoimentos, logos de clientes ou números inventados |
| Demais telas (compositor, calendário, biblioteca, fila, resultados, contas, assinatura, configurações) | Recebem a nova identidade pelos tokens. A estrutura é a do redesign anterior (PR #25) |

## 6. Validação

| Verificação | Resultado |
|---|---|
| Tour visual: 25 rotas × 1440/390 × claro/escuro | **100/100**: HTTP 200, sem rolagem horizontal, sem erro JS, **axe 0 violações** |
| Contraste dos tokens | 40/40 |
| Typecheck e lint | ok |
| Testes domain + connectors | 122 + 79 ok |
| E2E web (desktop + celular) | 82 ok, 4 ignorados por design |
| E2E de renderização dos editores (Card Editorial, Tela Dividida, layout) | **39/39 ok** |
| `next build` | ok |

**Correção encontrada nesta rodada:** os E2E de renderização estavam quebrados desde o PR #25. O editor passou a usar
`useConfirm`, mas o harness de teste (`e2e-render/editor-harness.tsx`) não tinha o `ConfirmProvider`. No app real o
provider existe, então não era defeito de produto. Agora o harness envolve o editor como o app faz.

Capturas: `docs/ux-redesign/signature/`.

## 7. O que NÃO foi feito (pendências reais)

As 9 experiências da missão não foram todas reconstruídas. O que falta, sem maquiagem:

1. **Compositor universal multi-conta:** a Publicação rápida agenda **uma conta por vez**. Selecionar várias contas e
   personalizar por rede exige mudança na ação de servidor e no modelo de campanha.
2. **Calendário:** sem navegação por teclado entre dias e sem filtro por rede (o filtro é por situação, campanha e conta).
3. **CriaFlow Studio:** o layout segue "prévia à esquerda + painel"; ainda não é "prévia dominante + timeline inferior".
   Não existem timeline multipista, legendas automáticas, edição em lote nem marca d'água na Tela Dividida, e por isso
   **não há controles para eles**. A landing lista isso como "Ainda não disponível".
4. **Media Workspace:** sem seleção múltipla com ações em lote nova; a Biblioteca recebeu só a identidade.
5. **Resultados:** sem comparação de períodos e sem filtro por rede. A aba "Insights com IA" já existia, marcada como
   "Aguardando autorização"; não foi ativada (não há integração, custo nem política de dados aprovados).
6. **Página de documentação do design system** (vitrine de componentes com todos os estados): não criada. Os tokens e
   regras estão neste documento e em `globals.css`.
7. **Componentes ainda faltando:** Combobox genérico, Drawer dedicado (existe `Sheet`), Progress genérico e Upload
   unificado.
8. **Preço dos planos, aprovação da Meta e plano da Zernio:** dependem de decisão comercial ou de terceiros.

**Pronto comercialmente: não.** O redesign não resolve o Gate B (migrations 19–26 ausentes em produção), os preços nem as aprovações de plataforma.
