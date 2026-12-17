# Card Editorial — workspace de edição imersivo

Refatoração **só de interface** do editor do Card Editorial, seguindo a imagem de referência. Validada exclusivamente na
homologação (`criaflow-demo`, workspace demo `estudio-aurora`). Nenhuma API, serviço, migration, permissão ou regra de
negócio nova.

## O que mudou

| Antes | Agora |
|---|---|
| Moldura do Studio com cabeçalho próprio + barra de ações sob a prévia | **Barra superior única**: voltar, trilha "Studio › Card Editorial", título editável inline (lápis), estado (Rascunho/Pronto…), "Alterações não salvas", **Salvar rascunho**, **Renderizar**, **Agendar** (só quando pronto) e menu **⋯** (Duplicar, Excluir) |
| Menu lateral do app aberto | **Recolhido em ícones** automaticamente nesta tela; a alça ainda expande. A escolha vale só para a tela (não altera a preferência salva) |
| Painel com cartões aninhados (borda dentro de borda) | Painel **plano**, seções separadas por linha, **abas fixas** no topo (Conteúdo / Estilo / Exportação) e rolagem própria |
| Largura fixa do painel | Painel **redimensionável** (arrastar a alça, setas ←/→, Home/End; duplo clique volta a 360 px). 300–520 px, até 42% da largura; lembrado só neste navegador |
| Prévia dividindo espaço com avisos e botões | **Palco amplo e centralizado**; barra da prévia com **formato** (Feed 4:5 / Quadrado 1:1 / Vertical 9:16), **zoom** 50–200% (−/+), **Ajustar à tela** e **Área segura** |
| Formato dentro da aba Exportação | Seletor na barra da prévia (efeito imediato); a aba Exportação mostra o resumo do arquivo (dimensões e tipo), os downloads e a legenda |
| Alerta vermelho grande com a lista de bloqueios | **Faixa compacta**: "Falta manchete e mídia." + **Editar conteúdo →** (abre a aba e foca o primeiro campo pendente). Contador de pendências na aba Conteúdo. Restrições e avisos em linhas curtas |
| Campos de arquivo nativos | **Áreas de envio** (clique ou arraste) com a dica real de cada tipo e o estado "Trocar …" com dimensões/duração |
| Celular: layout desktop empilhado | Layout próprio: barra compacta; **barra da prévia acima do palco** (formato, área segura, ampliar/recolher); prévia fixa compacta; abas e campos abaixo; **barra de ações fixa** (Salvar / Renderizar / Agendar) acima da navegação do app |

## O que NÃO mudou (verificado)

- Motor de render, prévia (`renderPreview`), exportação JPEG/MP4, upload do arquivo final, verificação do servidor:
  arquivos `lib/editorial/*` intocados; `save()`, `render()`, `downloadFinal`, `downloadPng`, `pick()`, `pickFromLibrary()` sem alteração.
- Validações: `exportBlockers` continua sendo a única regra que libera "Renderizar" e "Baixar PNG". A faixa compacta só
  **resume** os mesmos bloqueios.
- Limites reais exibidos via `sourceHint()`: **vídeo até 50 MB** (3 s a 15 min), foto até 20 MB, avatar/logo até 5 MB.
  Nenhum "100 MB" (a referência mostrava 100 MB; não foi copiado). A Biblioteca continua filtrando vídeos ≤ 50 MB.
- Permissões: sem `editContent`, os campos ficam desabilitados e não aparecem Salvar/Renderizar/⋯/downloads (como antes).
- Duplicar e Excluir usam as mesmas server actions; Excluir continua pedindo confirmação.

## Arquivos

- `apps/web/app/w/[workspace]/create/editorial/[id]/editor.tsx` — nova estrutura de interface (lógica preservada).
- `apps/web/app/w/[workspace]/create/editorial/[id]/page.tsx` — usa `StudioShell` em modo `fill` + `bare`.
- `apps/web/components/studio-shell.tsx` — modo `bare` (o editor desenha a própria barra). Aditivo.
- `apps/web/components/studio-frame.tsx` — no tablet (768–1023 px) desconta a barra de navegação inferior fixa do app,
  que antes cobria o rodapé dos editores em modo workspace.
- `apps/web/components/mobile-tab-bar.tsx` — marcador `data-mobile-tabbar` (para a medição acima).
- `apps/web/components/app-sidebar.tsx` — recolhimento automático nas rotas `/create/editorial/<id>`.
- `apps/web/e2e-render/{editor,layout}.spec.ts` — atualizados para a nova interface (mesmas verificações).

## Validação

| Verificação | Resultado |
|---|---|
| `tsc --noEmit` / `eslint .` / `next build` | OK / OK / OK |
| E2E principal (Playwright) | 98 passaram, 4 pulados |
| Editor real no navegador (`e2e-render`: editor, layout, tela dividida) — render JPEG/MP4 real, ffprobe | **25/25** |
| Domínio (vitest) | 388/388 |
| Contraste (tokens) | 78/78 |
| **Homologação — Card Editorial** (`homolog-card.json`), 7 resoluções: 1366×768, 1440×900, 1920×1080, 1024×768, 768×1024, 375×812, 320×640 | **145/145**, 0 erros de console |
| Regressão homologação: ux3 / ux1 / survey / tenant / z53 | 49/49 · 30/30 · 45/45 · 11/11 · 11/11 |
| Regressão homologação: ux2 | **22/22** em 2 rodadas seguidas (ver nota 1) |
| Regressão homologação: rc2 (Auto Clips) | **29/30** na 1ª rodada; depois interrompida pela cota diária (ver nota 2) |

Notas da regressão:

1. **ux2** — a sonda de interação do script clicava no primeiro botão da página; em Campanhas esse botão é "Filtrar"
   (formulário GET), que navega e derrubava a medição. Corrigido no **script** (só botões `type=button`); o app não mudou.
   Uma rodada intermediária mediu LCP de ~8 s em Início/Calendário; as duas seguintes mediram 0,8–2,2 s em todas as
   páginas. Trato como variação de rede/arranque a frio, não como regressão — mas é medição de laboratório, não de campo.
2. **rc2** — a falha da 1ª rodada foi "nenhum vídeo com transcrição salva e cortes" entre os 20 primeiros da Biblioteca
   (pré-condição de dados da demo). Rodadas seguintes pararam na etapa de importação porque o workspace de teste atingiu
   a regra real **"Limite de 20 importações por dia neste workspace"** — as próprias execuções do script consumiram a
   cota. A regra funcionou como esperado. Parei de executar para não consumir mais. O Auto Clips usa o mesmo `StudioShell`
   alterado aqui; na 1ª rodada suas etapas 1–7 executaram normalmente dentro dele.

Pontos medidos na homologação (amostra): em 1366×768 a página não rola, a prévia fica inteira e ocupa 64% da altura, o
palco não tem barra de rolagem a 100%; zoom +10% amplia (e "Ajustar" volta); o painel muda de largura pelo teclado; os
três formatos mantêm a proporção exata; limpar a manchete bloqueia "Renderizar", mostra "Falta … manchete" e
"Editar conteúdo" volta à aba e foca o campo; ao escolher Vídeo aparece "MP4 ou MOV até 50 MB"; "Excluir" abre a
confirmação (o teste **cancela** — nada foi excluído); no celular, Salvar/Renderizar ficam na barra fixa e o botão do
Assistente não os cobre.

A validação **não grava dados**: não salva, não renderiza e não exclui cards da demo (só altera estado local e descarta).
Salvar, renderizar e enviar o arquivo final real são cobertos pelo `e2e-render` (Supabase falso, render real).

## Achado durante o trabalho (regressão da entrega 2, corrigida)

A suíte `e2e-render` do editor **não faz parte** do E2E principal e não foi executada na entrega 2. Rodada agora como
linha de base, ela tinha **4 falhas** causadas pela entrega 2 (formato e legenda movidos para uma aba oculta, testes sem
atualização). Não era defeito funcional do app, mas era cobertura quebrada. Nesta entrega os testes foram atualizados e
passam (25/25). Recomendação: incluir `playwright.editorial.config.ts` (editor/layout) na rotina de verificação.

## Riscos e limitações remanescentes

- **Tablet em pé (768 px)**: o painel é limitado a 42% da largura para a prévia caber (47% da altura); por isso a alça
  quase não alarga o painel nessa largura. Em ≥ 1024 px o ajuste é livre (300–520 px).
- **Botão do Assistente IA no celular**: ele se desvia das ações fixas, mas pode ficar sobre conteúdo que rola (ex.: a
  aba "Exportação" em certa posição de rolagem). É o comportamento global do Assistente; não foi alterado aqui.
- **Zoom** é visual (CSS) sobre o canvas na resolução real do arquivo; não altera o arquivo exportado.
- A largura do painel fica no `localStorage` do navegador (não sincroniza entre dispositivos), por decisão: é
  preferência de visualização, não dado do card.

## Reversão

Interface pura: reverter o commit restaura o layout anterior. Sem migrations, sem dados alterados.
