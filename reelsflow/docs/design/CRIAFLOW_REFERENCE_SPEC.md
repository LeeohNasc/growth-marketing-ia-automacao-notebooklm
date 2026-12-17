# CriaFlow: especificação extraída das referências visuais

Fonte de verdade: as quatro imagens de referência (1672×941 px cada).

| Ref. | Conteúdo |
|------|----------|
| 01 | Ecossistema |
| 02 (img. 12) | Criar publicação em etapas, calendário, Studio |
| 03 (img. 13) | Composer com progresso horizontal, calendário, editor |
| 04 (img. 14) | Painel "Visão geral", referência prioritária |

Este documento registra:

- as medidas e cores amostradas;
- como cada uma virou token no código;
- e, explicitamente, onde a implementação **diverge** da referência, com o motivo.

## 1. Escala

A referência 04 foi tratada como uma janela de **1440 px CSS a DPR 1,161**, porque 1672 ÷ 1440 = 1,161.

- Toda medida em px da imagem foi convertida para CSS assim: `px_ref ÷ 1,161`.
- As capturas de comparação usam a mesma escala: viewport 1440×810, `deviceScaleFactor` 1672/1440, o que gera um arquivo de 1672×941.

| Elemento (ref. 04) | px na imagem | CSS (÷1,161) | Implementado |
|---|---|---|---|
| Barra lateral (largura) | 0–311 | 268 | `--sidebar-width: 16.75rem` (268 px) |
| Item ativo do menu (altura) | 98–143 (45) | 39 | `h-10` (40 px) |
| Item ativo (raio) | ~10 | ~9 | `rounded-[9px]` |
| Botão primário do topo (altura) | 22–71 (49) | 42 | `size="lg"` (44 px, alvo de toque ≥ 44) |
| Linha de indicadores (altura) | 121–256 (135) | 116 | ~116–120 px conforme o conteúdo |
| Espaço entre indicadores | ~23 | ~20 | `xl:gap-5` (20 px) |
| Linha 2: gráfico / próximas | 345–1112 / 1135–1652 | 661 / 445 (≈1,48 : 1) | `xl:grid-cols-[1.48fr_1fr]` |
| Raio dos cartões | 16–18 | 14–16 | `rounded-2xl` (18 px) nos cartões do painel |
| Título da página | ~36 | ~31 | `text-page-title` 30 px |

## 2. Paleta

Cores amostradas por moda e mediana em regiões da imagem. Os scripts de amostragem ficam fora do repositório (scratchpad).

| Papel | Amostra | Token (claro) |
|---|---|---|
| Barra lateral | `#11152C` | `--sidebar` |
| Item ativo do menu | `#39357D` | `--sidebar-active` |
| Cartão do workspace (rodapé da barra) | `#222946` | `--sidebar-card` |
| Fundo do conteúdo | `#F7F6FD` | `--background` |
| Cartões | `#FDFDFE` | `--card: #ffffff` |
| Primária (botões) | `#521AD6`–`#5619DA` | `--primary: #5419d8` |
| Ícone de indicador violeta / azul / rosa | `#EDEAFE` / `#EDF2FE` / `#FAEAFA` | `--tint-violet` / `--tint-blue` / `--tint-pink` |
| Selo ("Agendada", plano) | `#EDE9FE` | `--primary-soft` |
| Trilho de progresso | `#E7E9F6` | `--track` |
| Banner do Studio (gradiente) | `#E2DDFD` → `#D6A6FD` | `--banner-from/via/to` |

Ajustes de acessibilidade (WCAG 2.2 AA), verificados por `scripts/ux/contraste.mjs` (78/78 pares aprovados):

- `--chart-3`:
  - amostrado `#7B97F7` (2,76:1 sobre branco);
  - usado `#6F8CF2` (3,13:1, mínimo de 3:1 para elementos gráficos).
- `--success`:
  - `#166534` no lugar de `#15803d`;
  - o verde mais claro dava 4,00:1 sobre o próprio fundo tingido dos selos.

O tema escuro foi mantido como opção, em roxo. Ele não está nas referências e por isso não teve comparação visual.

## 3. Tipografia

- Uma família sem serifa (a já usada no produto).
- Pesos:
  - 700 no título da página e nos números dos indicadores;
  - 600 nos títulos de cartão;
  - 400/500 no restante.
- Tamanhos (CSS):

| Uso | Tamanho / altura de linha |
|---|---|
| Título da página | 30 / 38 |
| Número do indicador | 29 |
| Título de cartão | 18 / 26 |
| Menu | 15 |
| Corpo | 14–15 |
| Legendas e eixos | 12 |

## 4. Componentes implementados

- **Barra lateral**:
  - azul-marinho;
  - grupos sem rótulo (principal), "Studio ✦" e configurações;
  - rodapé com avatar, workspace e plano;
  - recolhível por uma alça na borda, com a escolha guardada em cookie.
- **Cabeçalho de página**:
  - título e subtítulo à esquerda;
  - à direita, busca (paleta de comandos), avisos (ponto só com não lidos) e "Criar publicação";
  - as abas da área ficam abaixo.
- **Visão geral (ref. 04)**, com dados reais:
  - **Indicadores**: Publicações, Alcance, Engajamento e Contas conectadas, com variação contra o período anterior de mesmo tamanho. A variação só aparece com base válida.
  - **Gráfico** "Desempenho das publicações": ganho diário (`dailyGains`), seletor de período 7, 30 ou 90 dias, dica ao passar o mouse ou pelas setas do teclado, e tabela para leitor de tela.
  - **Próximas publicações**: miniatura, ícone da rede, data relativa e selo.
  - **Banner do Studio** com o gradiente da referência.
  - **Uso do plano**, de `workspace_entitlements`.
- **Criar publicação (ref. 02/03)**:
  - progresso em 4 etapas (Conteúdo, Redes, Personalização, Prévia e agendamento), calculado pelo que já foi preenchido;
  - colunas Mídia + Legenda | Prévia | Configurações (data e hora, conta em cartões, resumo);
  - "Agendar" no cabeçalho.
- **Calendário (ref. 02/03)**:
  - grade em cartão;
  - eventos coloridos por rede, com ícone, título, horário e ponto de situação;
  - painel do dia selecionado com a legenda das situações;
  - seletor Dia / Semana / Mês / Lista;
  - filtros.
- **Studio (ref. 01/03)**:
  - ambiente escuro (`StudioShell`) com barra superior (voltar, ferramenta, "Exportar");
  - prévia dominante, painel de propriedades e trechos usados.

## 5. Divergências deliberadas

| # | Referência | Implementação | Motivo |
|---|---|---|---|
| 1 | Logo em triângulo/play | Monograma "C" atual, recolorido em roxo | Redesenhar o logo exige autorização explícita (proibição do pedido). |
| 2 | "IA Criativa" no menu; "IA: Melhorar legenda" | Ausentes | Não existe funcionalidade de IA no backend. Não criamos páginas ou botões falsos. |
| 3 | "Salvar rascunho" no composer | Ausente | Não há ação de rascunho na Publicação rápida. Rascunhos existem só em Campanhas e no Card Editorial. |
| 4 | Várias contas por publicação, com caixas de seleção | Uma conta por publicação (cartões de rádio) | É a regra atual do servidor (`quickScheduleAction`). Para várias redes, use Campanhas. A lógica de publicação não foi alterada. |
| 5 | Formatos Reels / Feed / Landscape | Ausente | O formato é decidido pela rede e pelo vídeo. Não existe seleção de formato no backend. |
| 6 | Publicar automaticamente, marca-d'água e legendas automáticas como interruptores | Ausentes | Não existem como configuração por publicação. A marca-d'água existe dentro do Card Editorial. Legendas automáticas não existem. |
| 7 | Série "Cliques" no gráfico | "Visualizações" | Cliques não são coletados (`CONTENT_METRICS`). |
| 8 | Studio com abas Editar / Texto / Áudio / Efeitos, zoom, brilho e contraste, linha do tempo com miniaturas | Painel atual da Tela Dividida e do Card Editorial; "trechos usados" como linha do tempo | Os recursos citados não existem. Nada foi simulado. |
| 9 | Painel sem "Precisa de atenção" | Faixa compacta recolhível, só quando há pendências reais | Esconder falhas de publicação ou de processamento é risco operacional. A faixa ocupa uma linha. |
| 10 | Sem "Primeiros passos" | Aparece só em workspace com passos pendentes | Orientação de onboarding já existente. |
| 11 | Barra superior com "+" e botão de recolher | "+" leva a Criar publicação; recolher virou alça na borda | Os dois controles no mesmo canto ficavam ambíguos. |
| 12 | Tema e conta no topo | No menu do cartão do workspace (rodapé da barra) | A referência não mostra esses controles. Eles continuam acessíveis. |
| 13 | Números da referência (24 publicações, 128,4 mil…) | Dados reais do workspace | Regra: nada de números fictícios. |

## 6. Validação visual

Comparações em `docs/design/reference/`:

- `visao-geral-ref14-vs-impl.webp`: lado a lado na mesma escala (1672×941).
- `visao-geral-ref14-diff.webp`: diferença absoluta pixel a pixel, ampliada ×3.
  - Média de 24,6 por canal (0–255).
  - A maior parte vem de conteúdo diferente: fotos, logo, números reais e a faixa de atenção.
  - **Esse número não é um percentual de fidelidade** e não deve ser lido assim.
- `composer-ref13-vs-impl.webp`, `calendario-ref12-vs-impl.webp` e `studio-ref13-vs-impl.webp`:
  - recorte da prancha de referência ao lado da captura;
  - as pranchas 02/03 têm escala diferente da tela real, por isso **não há diff de pixels** para elas, só comparação visual.

**Fidelidade por tela.** Avaliação qualitativa, não medida.

| Tela | Avaliação |
|---|---|
| Visão geral | Estrutura, ordem, proporções, paleta e tipografia equivalentes. Diferenças principais: logo, conteúdo real e faixa de atenção. |
| Criar publicação | Estrutura equivalente (cabeçalho, progresso, 3 colunas). Faltam os itens não funcionais da tabela acima. |
| Calendário | Estrutura equivalente (grade em cartão, eventos por rede, painel lateral). |
| Studio | Ambiente escuro, barra superior e prévia dominante equivalentes. A linha do tempo e as abas da referência não existem no produto. |
