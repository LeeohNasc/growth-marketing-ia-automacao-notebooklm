# Zellon AI — Editores imersivos (Editor de vídeo, Tela Dividida, Auto Clips, Card Editorial)

Refatoração de interface dos quatro editores seguindo as referências visuais. Só a camada de UI mudou: o motor de
renderização, o banco, as cotas, o limite de 50 MB por arquivo e as integrações continuam os mesmos.
Validação feita **apenas na homologação** (`criaflow-demo`, deploy `dpl_8YgNni7xn5Kfo1xS8JQFns4owxyo`).
Produção, PR #35 (continua rascunho), Stripe, orçamento de IA e Apify não foram tocados.

## O que mudou

### Base compartilhada — `apps/web/components/editor/workspace.tsx` (novo)
| Peça | Uso |
|---|---|
| `EditorHeader` | Barra superior compacta: voltar, "Studio ›" + ferramenta, nome editável, estado de salvamento e ações (Exportar/Salvar/Renderizar). Usada nos 4 editores. |
| `TitleInput` | Nome do projeto editável na barra (campo real, salvo pelo autosave existente). |
| `SaveStatus` | "Salvo" / "Salvando…" / "Não salvo — verifique a conexão", com `role=status`. |
| `ResizeHandle` | Alça acessível (`role=separator`): arrastar, setas ±20 px, Home/End, duplo clique restaura. |
| `usePanelSize` | Largura/altura de painel com limites, lembrada no navegador (localStorage, com falha silenciosa). |
| `useFitBox` | Maior caixa na proporção do arquivo final que cabe no palco (prévia sem rolagem). |
| `PanelSection` | Seção plana do painel (título + separador), substituindo cartões aninhados. |

Também:
- **Menu principal recolhido automaticamente** nos editores (`app-sidebar.tsx`): Card, Editor de vídeo, Tela Dividida (com id) e Auto Clips.
- **Etapas bloqueadas com cadeado** no `Stepper` (`composer-ui.tsx`), com "(bloqueada)" para leitores de tela. O mesmo componente é usado pela Publicação Rápida, que passa a mostrar o cadeado nas etapas ainda indisponíveis.
- **Botão do assistente**: na página que não rola (editores imersivos), o botão flutuante sobe acima de qualquer controle sob ele. Antes ele cobria "Continuar" no Auto Clips (visto na captura do 1º deploy desta entrega).

### Editor de vídeo (`create/studio/[id]`)
- Barra superior: nome do projeto (saiu do painel lateral), "Salvo", Desfazer/Refazer, **Exportar** (abre Propriedades, se recolhido, e foca a seção de exportação).
- Esquerda: trilho de ferramentas (Mídia, Áudio, Texto, Legendas) e Biblioteca, recolhível e com **largura ajustável**.
- Centro: prévia ampliada, com controles compactos de reprodução, Dividir, comparação de cor, modo foco e botão de Propriedades.
- Direita: propriedades contextuais em seções planas (Clipe, Cor, Exportar, Projeto), recolhível e com **largura ajustável**.
- Embaixo: linha do tempo com **altura ajustável** pela alça compartilhada.
- Modo foco, atalhos (Espaço, S, Del, Ctrl+Z/Y, F, Esc), duplicar/excluir projeto: mantidos.

### Tela Dividida (`create/split/[id]`)
- Prévia vertical grande e centralizada, com play, tempo e barra de busca logo abaixo.
- Painel lateral redimensionável com as abas **Fontes, Enquadramento, Trechos e Áudio**.
- Em Fontes: miniatura real (1º quadro do vídeo carregado), nome e duração/resolução/áudio. A troca é feita pela lista "Trocar pela Biblioteca…" (sem botão fictício), com Enviar e o aviso de 50 MB.
- "Trocar posição" no topo de Fontes.
- "Gerar vídeo final" fica fixo no rodapé do painel, e o **Exportar** do topo leva o foco até ele.
- A resolução de desenho da **prévia** subiu de 360 para 540 px de largura (só a prévia, para nitidez no palco maior). O arquivo final não mudou.

### Auto Clips (`create/clips`)
- Fluxo em 4 etapas no topo: **Vídeo, Transcrição, Momentos, Gerar cortes**. As etapas que ainda não podem rodar aparecem com cadeado, e o botão **Continuar** leva à próxima etapa disponível.
- Esquerda: origem compacta (Biblioteca / Outro link / **YouTube (referência)**), busca, "Enviar novo arquivo" com o limite real e a lista com miniaturas.
- Centro: player do **vídeo efetivamente selecionado**, só ele, com nome e origem, mais os momentos sugeridos.
- Direita: ações contextuais: Transcrever áudio, Usar transcrição salva, Importar SRT/VTT; depois Momentos e Gerar cortes.
- A prévia agora carrega o vídeo selecionado pela URL assinada que já existia (`getPlaybackUrlAction`), com `preload="metadata"`: o arquivo só é baixado ao tocar.

### Card Editorial (`create/editorial/[id]`)
- Passou a usar o `EditorHeader` compartilhado (título interno, estado, Salvar/Renderizar no topo) e a alça de largura compartilhada.
- O layout imersivo da entrega anterior foi mantido.

## Validação (medida)

### Local
| Verificação | Resultado |
|---|---|
| `tsc --noEmit` | OK |
| `eslint .` | OK (0 problemas) |
| `next build` | OK |
| E2E principal (Playwright) | **98 passaram**, 4 ignorados (já condicionais) |
| E2E de render/editores (`playwright.editorial.config.ts`, inclui `editor`, `layout`, `split`, `autoclips`, `studio*`) | **72 passaram**, 6 ignorados (`studio-long`, só com `STUDIO_LONG=1`) |
| Domínio (vitest) | **388/388** |
| Contraste (`scripts/ux/contraste.mjs`) | **78/78** pares ≥ mínimo |

### Homologação
| Script | Resultado |
|---|---|
| `verificacao-editores` (novo, nesta pasta de evidências) | **61/61**: menu recolhido, sem rolagem da página, cabeçalho, abas, alças pelo teclado, Exportar → foco, miniaturas decodificadas, etapas bloqueadas, YouTube só referência, 50 MB, foco visível por teclado e assistente sem cobrir controles em 1366/1440/1920 |
| Card Editorial (`card`) | 145/145 |
| UX 1 / UX 2 / UX 3 | 30/30 · 22/22 (repetido após o último deploy) · 49/49 |
| Levantamento de telas (`survey`) | 45/45 |
| Isolamento entre workspaces (`tenant`) | 11/11 |
| Z5.3 | 11/11 |
| RC2 (Auto Clips com importação) | **20/21: os passos 4–7 não foram executados.** A homologação atingiu o limite real de 20 importações por dia no workspace (o app mostra "Limite de 20 importações por dia neste workspace atingido."). Não é defeito da interface, mas o fluxo de importação/cancelamento **não foi revalidado nesta entrega**. |

Card, UX 1, UX 3, survey, tenant e Z5.3 rodaram no deploy anterior (`dpl_4ZMJZqAX…`). O último deploy só alterou o
posicionamento do botão do assistente; depois dele foram repetidos `verificacao-editores`, UX 2 e as capturas.

### Rolagem da página, antes × depois (px além da janela; 0 = cabe na tela)
| Editor | 1366×768 | 1440×900 | 1920×1080 | 768×1024 | 375×812 |
|---|---|---|---|---|---|
| Editor de vídeo | 0 → 0 | 0 → 0 | 0 → 0 | 0 → 0 | 1494 → 1246 |
| Tela Dividida | 0 → 0 | 0 → 0 | 0 → 0 | **88 → 0** | 1013 → 670 |
| Card Editorial | 0 → 0 | 0 → 0 | 0 → 0 | 0 → 0 | 800 → 800 |
| Auto Clips | 0 → 0 | 0 → 0 | 0 → 0 | **88 → 0** | **667 → 1292** |

Nenhum caso tem rolagem horizontal. No celular a rolagem é esperada (painéis empilhados). No Auto Clips ela
**aumentou**, porque o celular agora mostra o player do vídeo e as três áreas completas, onde antes mostrava só um
cartão do vídeo.

Capturas: `docs/evidencias/editores-ux/antes/` e `depois/` (`<editor>-<largura>x<altura>.png` + `meta.json`).

## Riscos e limites conhecidos
- **Tráfego do Supabase Free**: a prévia do Auto Clips agora busca a URL assinada do vídeo selecionado. Com `preload="metadata"` só os metadados descem até o usuário tocar, mas tocar consome egress (o Editor de vídeo e a Tela Dividida já faziam isso).
- **Publicação Rápida** herda o cadeado do `Stepper`: mudança visual, sem mudança de regra.
- **Alças de redimensionar** só aparecem a partir de `md`/`lg`. Em tablet e celular os painéis empilham. Arraste por toque não foi testado em aparelho físico.
- **Exportação real** do Editor de vídeo e da Tela Dividida não foi refeita na homologação nesta entrega. O motor não mudou, e os testes de render locais (72) passaram.
- A verificação de homologação depende de um utilitário local de login (`audit-rc2/lib.cjs`), fora do repositório, que lê a senha de arquivo local. Nenhuma credencial está no script.

## Reversão
Só arquivos de interface mudaram (nenhuma migration, rota de API ou serviço novo). Para reverter basta voltar o commit
desta entrega e publicar novamente na homologação.
