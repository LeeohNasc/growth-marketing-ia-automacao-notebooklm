# CriaFlow Clean Premium

Branch `claude/criaflow-clean-premium`, sobre `claude/criaflow-signature` (#26), que por sua vez está sobre `claude/criaflow-ux-redesign` (#25).
Só interface e testes. **Nenhuma migration, segredo, Stripe, Zernio, contrato de API ou dado de produção foi alterado.**

**Esta direção substitui a paleta Signature** (Obsidian/Iris/Champagne + serifa) do #26. Do #26 ficam a estrutura (Central de Comando, paleta de comandos, landing em seções, harness de testes corrigido); a identidade visual é a desta especificação.

## 1. Tokens (`apps/web/app/globals.css`)

### Claro (padrão)
| Token | Valor | Observação |
|---|---|---|
| `--primary` | `#2563EB` | botões, links, seleção (5,17:1 com texto branco) |
| `--primary-soft` | `#EFF6FF` | item ativo da navegação, destaques |
| `--background` | `#F8FAFC` | |
| `--card` (Surface) | `#FFFFFF` | |
| `--foreground` | `#111827` | |
| `--muted-foreground` | **`#606F85`** (ajuste) | `#64748B` dá 4,34:1 sobre `#F1F5F9` e 4,37:1 sobre Primary Soft, abaixo de AA |
| `--border` | `#E2E8F0` | divisórias (decorativas) |
| `--input` | `#8592A6` (novo) | borda de campos ≥ 3:1 (WCAG 1.4.11) |
| `--ai` | `#7C3AED` | só para recursos de IA |

### Escuro
| Token | Valor | Observação |
|---|---|---|
| `--background` | `#0B1120` | |
| `--card` | `#111827` | |
| `--popover`/`--muted` (Surface Elevated) | `#1E293B` | |
| `--border` | `#334155` | |
| `--foreground` | `#F8FAFC` | |
| `--muted-foreground` | `#94A3B8` | |
| `--primary` | `#3B82F6` | **texto do botão primário escuro (`#0B1120`)**: branco sobre `#3B82F6` dá 3,68:1 e reprova AA |
| `--ai` | `#A78BFA` | |

### Estados semânticos (claro / escuro)
| Estado | Claro | Escuro | Uso |
|---|---|---|---|
| success | `#166534` | `#4ADE80` | publicado, conectado |
| warning | `#92400E` | `#FBBF24` | requer revisão, reconexão |
| error (`destructive`) | `#B91C1C` | `#F87171` | falha |
| info | `#075985` | `#38BDF8` | avisos neutros |
| pending | `#475569` | `#CBD5E1` | agendado, rascunho |
| processing | `#4338CA` | `#A5B4FC` | em andamento: **índigo**, distinto de erro e da ação primária |
| disabled | `#94A3B8` | `#64748B` | |

Todo selo de status leva ponto + texto (`JobStatusBadge`); a cor nunca é o único sinal.
`node scripts/ux/contraste.mjs` verifica 62 pares (texto ≥ 4,5:1, inclusive sobre o fundo tingido de 12% dos selos e alertas; foco, campos e gráficos ≥ 3:1): **62/62**.

**Por que os tons claros ficaram mais escuros que os usuais (`#15803D`, `#B45309`, `#DC2626`…):** o tour com axe reprovou selos e alertas tingidos no tema claro (4,0 a 4,27:1). Os valores acima passam sobre o fundo tingido.

## 2. Tipografia
- **Geist Sans** (interface) e **Geist Mono** (horários, durações, dimensões, IDs). Ambas OFL, auto-hospedadas (`public/fonts`, licença em `LICENSE-geist.txt`).
- Geist Mono só via utilitário `text-tech`, aplicado em 19 pontos: horários da fila, calendário, agenda, histórico, campanhas; durações e dimensões da biblioteca; tempos dos editores.
- Escala: `text-page-title` 28/600 · `text-section-title` 20/600 · `text-card-title` 16/600 (`CardTitle`) · corpo 14–16 · `text-caption` 13 · `text-eyebrow` 12 · `text-metric` 28 tabular · `text-display`/`text-headline` só na landing.
- A **Inter** continua em `public/fonts` exclusivamente para o renderizador do Card Editorial: trocar mudaria os JPEG/MP4 finais já publicados.

## 3. Mudanças por tela
| Tela | Mudança |
|---|---|
| Global | Tema **claro como padrão** (escuro e "do sistema" continuam escolhíveis e persistem). Conteúdo alinhado à esquerda em todas as páginas (antes cada página centralizava com largura diferente e a borda esquerda "pulava"). Item ativo da navegação em Primary Soft. Botão outline com borda mais leve. |
| Central de Comando | Título 28 px sem serifa, data em legenda, horários em Geist Mono |
| Fila, histórico, campanhas | Horários e datas em Geist Mono; status "agendado" = pending, "em andamento" = processing |
| Calendário | Barra reorganizada: navegação + mês + visualização numa linha; filtros (agrupados) na seguinte. Antes os filtros ficavam soltos com vão |
| Biblioteca | "Nova coleção" e "Selecionar todos da página" numa única linha de ações (antes eram duas linhas órfãs) |
| Studio (Tela Dividida) | **Prévia dominante**: coluna flexível com palco escuro; controles em painel lateral fixo de 420 px. O palco usa os tokens escuros só nele; o resto da tela respeita o tema escolhido |
| Resultados | Barras "Por conta" com container query: em coluna estreita (1024 px) conta e barra empilham. Antes transbordavam 70 px |
| Nova campanha | Linha de conta quebra em telas de 360 px (antes transbordava 3 px) |
| Contas conectadas | No celular, ações (Pausar, menu) quebram para a linha de baixo; antes o nome virava "E…" e o @ sumia a 390 px |
| Fila | Data e hora sem quebra dentro da célula (antes 4 linhas a 390 px) |
| Marca | Favicon (`app/icon.svg`) na paleta Clean Premium; ainda usava obsidian/iris da Signature |
| Landing | Tipografia Geist, capturas da interface real refeitas no tema claro, CTA final em Primary Soft, sem serifa/itálico decorativo |

## 4. Larguras de conteúdo (regra)
Conteúdo sempre alinhado à esquerda, em 3 níveis (antes havia 6 valores e a borda direita "pulava" entre telas):

| Nível | Classe | Telas |
|---|---|---|
| Formulário/leitura | `max-w-3xl` | avisos, conectar conta, novo/editar padrão |
| Padrão | `max-w-5xl` | contas, assinatura, configurações, automações, nova campanha, editores, padrões, análise de vídeo |
| Dados | `max-w-7xl` | Central de Comando, compositor, calendário, biblioteca, fila, publicadas, campanhas, resultados |

O Studio e o Card Editorial não têm limite: ocupam a área toda.

## 5. Validação (código final, commit desta entrega)
| Verificação | Resultado |
|---|---|
| Tour 25 rotas × 360/390/768/1024/1440 × claro/escuro | **250/250**: HTTP 200, 0 rolagem horizontal, 0 erro JS, 0 violação axe ([log](clean-premium/tour-250.txt)) |
| Contraste dos tokens (`scripts/ux/contraste.mjs`) | 62/62 |
| Typecheck (`pnpm -r typecheck`) e lint (`pnpm -r lint`) | ok |
| Unitários: domain + connectors + scripts | 122 + 79 + 3 ok |
| E2E de renderização (Card Editorial, Tela Dividida, layout) | 39/39 |
| `next build` | ok |
| E2E web (desktop + celular) | 82 ok, 4 ignorados por design (API de cobrança, só no projeto desktop) |

**Primeira rodada do tour** (antes das correções): 246/250. Falhas: nova campanha a 360 px (3 px) e resultados a 1024 px (70 px), nos dois temas. Ambas foram corrigidas e o tour foi refeito por completo.

Os testes rodam contra Supabase **local** com dados fictícios. Nada foi executado no banco de produção.

## 6. Evidências
`docs/ux-redesign/clean-premium/` contém 58 capturas reais (webp):
- 13 telas × 1440/390 × claro/escuro: landing, login, Central de Comando, compositor, calendário, biblioteca, campanhas, fila, resultados, contas, Studio, assinatura, configurações.
- 6 modais: paleta de comandos, confirmação destrutiva (aberta e cancelada; nada foi desconectado), menu do celular.

## 7. Auditoria visual e checklist de UX/UI
| Item | Situação | Observação |
|---|---|---|
| Tipografia: Geist Sans na interface, Geist Mono só em dados técnicos | ✅ | Restou 11 px só em `kbd` de atalho (Esc, Ctrl K); trechos do Studio subiram para 12 px |
| Escala de títulos (página 28, seção 20, card 16) | ✅ | Via utilitários; títulos de página e `CardTitle` padronizados |
| Cores só por token | ✅ com exceção declarada | Exceções intencionais: canvas de prévia do Studio e área de mídia preta da prévia de post (simulam o vídeo) |
| Estado nunca só por cor | ✅ | Selos com ponto + texto; barras de limite com texto "limite atingido" |
| Processando ≠ falha | ✅ | processing índigo; erro vermelho; textos distintos |
| Alinhamento e larguras | ✅ | 3 níveis, alinhado à esquerda |
| Espaçamento | ✅ parcial | Cards e seções consistentes; não houve medição sistemática de ritmo vertical em todas as telas |
| Navegação | ✅ | Item ativo em Primary Soft + marcador; menu do celular igual ao desktop; paleta Ctrl/⌘ K |
| Formulários | ✅ | Borda de campo ≥ 3:1 (`--input`); rótulos visíveis; um botão primário por formulário |
| Tabelas | ✅ parcial | Fila e campanhas rolam dentro do próprio contêiner no celular (sem rolagem da página); não há versão em cartões para celular |
| Modais | ✅ | Confirmação destrutiva com foco inicial em "Cancelar" e ação em vermelho com texto |
| Studio | ✅ parcial | Prévia dominante com palco escuro; sem timeline (ver pendências) |
| Responsivo 360–1440 | ✅ | 250/250 |
| Tema claro e escuro | ✅ | Claro é o padrão; escolha persiste |
| WCAG 2.2 AA | ⚠️ não declarado | axe 0 é necessário, não suficiente; falta teste manual (ver pendências) |

## 8. Pendências reais (não feito)
1. **Revisão individual profunda não cobriu todas as 15 áreas.** Revisadas com mudança estrutural: Central de Comando, calendário, biblioteca, Studio, landing, navegação. As demais (login/cadastro, onboarding, compositor, campanhas, fila, resultados, contas, assinatura, configurações) receberam tokens, tipografia e estados, e passaram pelo tour, mas sem redesenho de hierarquia.
2. **Studio:** sem timeline multipista, legendas automáticas, edição em lote ou marca d'água, e por isso sem controles para eles. A página não ocupa a altura total da janela (o palco rola com a página).
3. **Card Editorial:** não recebeu o palco escuro (o layout tem testes de proporção próprios; mudar exige revisão dedicada).
4. **Resultados:** os dois blocos de 4 métricas ("no período" e "acumulado") ainda se parecem demais e confundem; não há comparação de períodos.
5. **Componentes:** Combobox genérico, Progress genérico e Upload unificado não foram criados; não há página-vitrine do design system.
6. **Acessibilidade:** o axe automatizado não equivale a conformidade WCAG 2.2 AA. Falta teste com leitor de tela (NVDA/VoiceOver) e revisão manual de teclado em todos os fluxos.
7. **Comercial:** preços, aprovação da Meta e plano da Zernio continuam pendentes. **Não está pronto comercialmente.**
8. **Tabelas no celular:** fila e campanhas rolam horizontalmente dentro do contêiner; uma versão em cartões seria mais legível.
9. **Sem prévia publicada:** esta branch não foi enviada à Vercel. A prévia da Vercel usa o Supabase de produção (sem as migrations 19–26), então não serve para validar este redesign com dados reais.
