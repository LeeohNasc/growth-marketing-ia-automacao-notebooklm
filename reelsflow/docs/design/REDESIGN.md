# Redesign Zellon AI — design system e plano de fases

Status: **Fase 0 (estrutura global) em homologação**. Fases 1–8 aguardam aprovação. Produção: NO-GO.

## Princípios
- Mesma identidade: logo, roxo primário `#5419d8`, barra azul-marinho, fonte Geist.
- Nenhuma funcionalidade removida: toda tela existente continua alcançável pelo menu, pelas abas da área ou pela busca (Ctrl K).
- Sem ferramentas, efeitos, IA ou motor de exportação novos; o redesign é de layout.

## Tokens (app/globals.css)
| Token | Valor | Uso |
|---|---|---|
| `--sidebar-width` | 14.5rem (232 px) | barra lateral expandida |
| `--sidebar-width-collapsed` | 4.5rem | barra recolhida (ícones) |
| `--attention-dot` | `#f59e0b` | ponto âmbar de atenção na barra lateral |
| barra superior | 3.75rem (60 px) | `TopBar` |
| `max-w-page` (`--container-page`) | 105rem (1680 px) | painéis, tabelas, grades e listas: ocupam a tela até 1920 px |
| `max-w-form` (`--container-form`) | 64rem (1024 px) | formulários e leitura (Configurações, Assinatura, Automações, Nova campanha, Avisos) |

## Títulos de página
O título da página é o nome da área no menu lateral; a aba ativa indica a seção (ex.: Publicações › Fila / Publicadas).
Exceções: Campanhas (atalho próprio no menu) e telas abertas pelo menu Criar, que usam o nome do item (Publicação rápida, Planejar em lote, Nova campanha).
O título da aba do navegador usa o nome da seção.

Composer (Publicação rápida), Planejar em lote e Prévia do feed mantêm a largura atual (85rem) até as fases 3 e 4.
A grade da Biblioteca ganha colunas em telas largas (mín. 10,5rem por cartão) em vez de esticar os cartões.

## Componentes da casca
- **AppSidebar / SidebarBody**: logo → botão **Criar** → 6 áreas (Início, Calendário, Publicações, Biblioteca, Studio, Resultados) → grupo **Workspace** (Contas conectadas, Configurações) no rodapé → cartão do workspace (nome em até 2 linhas; nome completo na dica e no menu). A mesma estrutura aparece na gaveta do celular.
- **Atalho Campanhas**: sub-link fixo sob Calendário (Campanhas e lotes continua também como aba do Calendário).
- **Contadores**: Publicações mostra o número de publicações com falha definitiva / em revisão / incertas; Contas conectadas mostra um ponto quando há conta para reconectar ou pausada. Mesmos critérios do bloco "Precisa de atenção" do Início.
- **CreateMenu** (tecla `C`): Publicar (publicação rápida, planejar em lote, nova campanha) e Studio (projeto de vídeo, card, tela dividida). Só aparece para papéis que podem editar conteúdo.
- **TopBar** (desktop): trilha workspace › área › tela, busca (abre a paleta Ctrl K) e sino de avisos com ponto de não lidos.
- **PageHeader**: título, subtítulo e ações da própria página; abas da área abaixo. A prop `global` ficou sem efeito (busca/avisos/criar migraram para a casca).
- **GlobalActions**: só na barra do celular (busca e avisos).

## Fases
0. Estrutura global — navegação, barra lateral, barra superior, cabeçalhos, tokens. **(atual)**
1. Início (dashboard) · 2. Biblioteca · 3. Calendário · 4. Composer · 5. Publicações · 6. Studio (layout apenas) · 7. Mobile (barra inferior) · 8. Homologação completa.

Cada fase: typecheck, lint, testes automatizados, navegação, responsividade (1920×1080, 1366×768, 390×844), regressão, capturas e comparação com o protótipo.
