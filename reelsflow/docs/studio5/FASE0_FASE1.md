# Studio 5.0 — Fase 0 (auditoria) e Fase 1 (estrutura)

Branch: `claude/zellon-studio-5`. Escopo autorizado: Fases 0 e 1; tela dividida **sem alterar o motor de renderização**.
Ambiente de verificação: app local (porta 3200) + Supabase local, projeto de QA `estudio-aurora`. Nada publicado.

## Fase 0 — o que já existia (preservado)

| Região da referência | Situação antes | Arquivo |
|---|---|---|
| Cabeçalho: nome editável, status de salvamento, desfazer/refazer, Exportar roxo | existia | `editor.tsx` (`EditorHeader`) |
| Barra de ferramentas horizontal | **não**: trilho vertical Mídia/Áudio/Texto/Legendas | `editor.tsx` |
| Painel de mídia: busca, enviar, miniaturas, duração, Adicionar/Sobrepor | existia (sem abas Fontes/Cortes sugeridos; sem tamanho do arquivo) | `editor.tsx` |
| Prévia no formato do projeto, play, tempo, Dividir, tela cheia, modo foco, zonas seguras | existia | `editor.tsx` |
| Painel direito | atalhos Vídeo/Áudio/Cor/Saída rolando um único inspector | `editor.tsx` |
| Legendas: transcrição, idiomas, tradução, estilos, segmentos | existia (no painel esquerdo) | `captions-panel.tsx` |
| Enquadrar: zoom/posição/rotação/opacidade, quadros-chave | existia (dentro de "Clipe") | `editor.tsx` |
| Tela dividida no Studio | existia só 50/50 (2ª trilha, com troca de metade); 60/40 e 40/60 só no editor de tela dividida | `overlay-panel.tsx`, `create/split` |
| Timeline: régua, playhead, miniaturas reais, ondas reais, zoom, encaixe, marcadores, faixa de legendas, altura ajustável | existia | `timeline.tsx`, `waveform.tsx` |
| Cortes sugeridos | ferramenta própria (`create/clips`) | `auto-clips.tsx` |

## Fase 1 — o que mudou (só estrutura; nenhuma função removida)

- Barra horizontal **Vídeos · Cortar · Legendas · Enquadrar · Áudio · Texto** (Texto mantido: é função existente).
  Cada ferramenta troca o **painel contextual da direita**; clicar na ativa recolhe/abre o painel.
- Painel esquerdo fixo de mídia com abas **Fontes** (Biblioteca real) e **Cortes sugeridos** (atalho real para `create/clips`).
- Painel direito por ferramenta:
  - Vídeos: velocidade/transição, congelar quadro, predefinições, cor, ordem, duplicar/excluir, projeto.
  - Cortar: início/fim no original, duração, **Dividir no cursor**, silêncios e pausas, duplicar/excluir.
  - Legendas: painel de legendas completo (antes ficava à esquerda).
  - Enquadrar: zoom, posição, rotação, opacidade, quadros-chave, centralizar + sobreposições (PiP / tela dividida 50/50) e atalho para o editor de tela dividida (60/40, 40/60).
  - Áudio: música, narração, mistura/loudness + volume/mudo/fades do clipe.
  - Texto: textos e marca d'água.
  - Exportar (botão do cabeçalho): formato, resolução, qualidade, direitos, progresso.
- Larguras padrão: mídia 340 px (máx. 25%), contextual 360 px (máx. 27%); ambas redimensionáveis e recolhíveis.
- Seleções na timeline/prévia abrem a ferramenta correspondente (legenda → Legendas, texto → Texto, sobreposição → Enquadrar).

## Lacunas restantes em relação à referência (Fase 2+)

| Lacuna | Motivo | Proposta |
|---|---|---|
| Editor ainda dentro da moldura do app (barra lateral e topo globais) | exige mudança no layout do workspace | modo Studio em tela inteira por padrão, com logo "Zellon AI Studio" |
| Cartões de mídia sem miniatura grande, resolução e tamanho do arquivo | os dados de resolução/tamanho precisam vir do banco (`media_assets`) | Fase 2, só com dados reais |
| Faixas "Vídeo A / Vídeo B" com ícone de visibilidade | a timeline atual nomeia "Vídeo", "Sobreposição", "Música"; visibilidade por faixa não existe no motor | renomear sem fingir visibilidade; visibilidade só se o motor suportar |
| Selo de tempo no playhead e controles anterior/próximo junto do play | ajustes visuais da prévia/timeline | Fase 2 |
| Lista de segmentos de legenda com play individual no estilo da referência | o painel atual edita por vídeo; play individual = seek | Fase 2 |
| Tela dividida 60/40 e 40/60 dentro do Studio | exigiria mudar o renderizador (não autorizado) | atalho para o editor de tela dividida |

## Medições (app local, projeto de QA em 1:1)

Lado da prévia, em px, medido pelo Playwright. Nenhum tamanho tem rolagem horizontal (`scrollWidth` = largura da janela).

| Janela | Antes | Depois |
|---|---|---|
| 1920×1080 | 644 | 685 |
| 1440×900 | 491 | 510 |
| 1366×768 | 392 | 411 |
| Tablet 1024×768 | 392 | 411 |
| Celular 390×844 | 332 | 332 |

- No desktop (≥1024 px) o Studio ocupa a janela inteira; a seta do cabeçalho volta ao app.
- No celular a moldura do app continua; a barra de ferramentas rola na horizontal.

---

# Fase 2: refinamento visual

Nenhuma mudança em banco, cobrança, APIs ou motor de renderização. Nenhuma função removida.

## Linha do tempo
- **Trilhas nomeadas pelo conteúdo real.** Cada rótulo tem um ícone na cor da faixa e um resumo:
  - Vídeo A: "N clipes";
  - Vídeo B / Vídeo C: "N sobreposições";
  - Texto: "N textos";
  - Legenda: "N segmentos";
  - Áudio: nome da música, ou "Sem música".
- **Cursor:** linha com brilho, cabeça em losango e indicador do tempo atual em décimos (`playhead-time`).
- **Cores das faixas:** as sobreposições usavam `chart-4`, que não existe no tema, e ficavam sem cor. Agora são azul-claro. A música é turquesa; as legendas, âmbar com cantos arredondados.
- **Altura padrão:** 30% da altura do editor (era 25%), o piso da referência (30–35%). Continua redimensionável.
- **Coluna de rótulos:** 124 px no desktop e 88 px no celular.

## Forma de onda
- Barras turquesa espelhadas com linha central.
- Desenhada na largura real do elemento, com densidade de pixels até 3x. Antes era um canvas fixo de 240 px esticado.

## Biblioteca de mídia
- Miniatura 16:9 com a duração sobreposta.
- Resolução real do arquivo, vinda de `media_assets.width/height`, que já era carregada e não aparecia.
- Selos "sem áudio" e "na linha do tempo".
- Botões mais compactos.
- O tamanho em bytes não aparece: exigiria mudar a consulta.

## Legendas
- Cada trecho mostra número, intervalo (início → fim) e duração.
- O trecho sob o cursor fica destacado (`aria-current`).
- O título duplicado "Legendas" foi removido do painel.

## Paleta e layout
- Tokens da referência (#0D101B, #161927, #202333, #7857ED, #6745D6, #F1F2F7, #A6ABC1, #30344A) aplicados só dentro do Studio e só no tema escuro (`.dark .studio5`). O resto do app não muda.
- Texto sobre o roxo é branco (contraste 4,8:1).
- No celular, a barra de ferramentas mostra ícone sobre rótulo, e as seis ferramentas cabem sem rolagem.
- No Studio desktop, o botão do assistente sai de cima da linha do tempo e vai para o topo.

## Ambiente de testes
- O stub `getPlaybackAction` resolve o id da Biblioteca para o `storage_path`, como a action real faz. Isso corrigiu o teste "vídeo da Biblioteca no card".
