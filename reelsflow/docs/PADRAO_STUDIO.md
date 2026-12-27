# Padrão oficial Zellon AI Studio

**Aprovado pelo proprietário em 27/12/2026.** O **Editor de vídeo** é a referência obrigatória de identidade visual e estrutura para todos os editores atuais (Editor de vídeo, Auto Clips, Card Editorial, Tela Dividida) e futuros da plataforma.

## Regras obrigatórias
| Regra | Como cumprir (componentes que já existem) |
|---|---|
| Tela cheia | A página do editor usa `<StudioShell fill bare>` (`components/studio-shell.tsx`). A moldura (`StudioFrame`) marca `data-editor-fullscreen`; o CSS esconde a navegação geral (`[data-app-chrome]`, `[data-mobile-tabbar]`) e a restaura ao sair. Nunca exigir F11. |
| Paleta unificada | Só os tokens de `.zellon-editor` / `.studio5` em `app/globals.css`: fundo `#0d101b`, painéis `#161927`, superfícies/hover `#202333`, primária `#7857ed`, texto `#f1f2f7`, texto secundário `#a6abc1`, bordas `#30344a`. Usar as classes semânticas (`bg-background`, `bg-card`, `text-muted-foreground`, `border`, `bg-primary`…); **proibido** usar cor fixa (hex) ou paleta nova dentro de um editor. |
| Cabeçalho compartilhado | `EditorHeader` (`components/editor/workspace.tsx`), com 48 px: voltar ao Studio, trilha "Studio › ferramenta", título/estado e ações. O lugar do assistente (`data-assistant-slot`) já vem nele. |
| Componentes compartilhados | Painéis e seções de `components/editor/workspace.tsx`, abas `EditorTabs`/`EditorTabPanel` (`components/ui/editor-tabs.tsx`), botões e campos de `components/ui`. Não criar variantes locais do que já existe. |
| Tipografia, ícones, espaçamentos | Fonte Geist (do app); ícones `lucide-react` em `size-4` (cabeçalho e barras) ou `size-3.5` (detalhes); espaçamentos da escala Tailwind já usada no Editor de vídeo (`gap-2/3`, `p-3/4`). |
| Navegação | O botão voltar do cabeçalho sempre leva ao Studio (`/w/{slug}/create`). As abas seguem WAI-ARIA (setas, Home, End). |
| Responsividade | Desktop, tablet (1024) e celular (390): sem rolagem horizontal, sem botões cortados ou escondidos atrás de rolagem, painéis sempre alcançáveis. Abaixo de 768 px a página rola na vertical. |
| Assistente | Nos editores ele fica no lugar reservado do cabeçalho e nunca cobre controles. |
| Funcionalidades | Mudança de padrão visual não altera regra de negócio, banco, API, cobrança, cota, IA ou motor de processamento. |

## Verificação antes de publicar um editor novo ou alterado
1. Capturas e medição nos 5 tamanhos (1920, 1440, 1366, 1024×768, 390×844): moldura igual à janela, `scrollWidth` igual à largura, 0 botões fora da tela, assistente sem cobrir controles, tokens computados iguais aos do Editor de vídeo. Script de referência usado na rodada 18 (TEST_STATUS).
2. Entrar e sair do editor: a navegação geral some e volta (desktop e celular).
3. e2e editorial (`playwright.editorial.config.ts`) sem falhas.
4. Diff sem arquivos de banco, API, cobrança, cotas ou workers, salvo autorização específica.
