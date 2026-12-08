# Auditoria do CriaFlow Studio (antes do Studio AI 3.0)

Data: 2026-12-04. Base: branch `claude/criaflow-reference-ui` (commit `0e99d67`).

Método:
- leitura do código: `apps/web/app/w/[workspace]/create/**`, `apps/web/lib/split`, `apps/web/lib/editorial`, `packages/domain/src/{split,editorial}`, migrations e worker;
- execução dos testes de renderização real: 39/39 (Chromium + ffprobe).

Classificação de cada recurso:
- **operacional**: funciona de ponta a ponta, e o que aparece na prévia sai no arquivo final;
- **parcial**: existe, mas limitado;
- **simulado**: só controle visual, sem efeito real;
- **ausente**: não existe.

## Arquitetura atual (fato)

- **Dois editores independentes**, cada um com tabela e modelo próprios:
  - Tela Dividida: `split_projects`;
  - Card Editorial: `editorial_cards`.
  - Não há um "projeto de Studio" genérico nem linha do tempo de vários clipes.
- **Renderização no navegador**:
  - WebCodecs + `mediabunny`, gerando H.264 + AAC em MP4;
  - prévia e arquivo final usam as mesmas funções de layout do pacote `domain`, o que garante que o que se vê é o que sai;
  - a aba precisa ficar aberta durante a renderização;
  - o servidor não renderiza nada.
- **Worker** (Node + ffmpeg/ffprobe): só analisa os envios (verificação, miniatura) e publica. Não renderiza edições.
- **Ciclo do arquivo final**: entra na Biblioteca como mídia nova, passa pela verificação do worker e pode ser agendado. Os originais nunca são alterados (edição não destrutiva).

## Recursos

| Recurso | Situação | Detalhe |
|---|---|---|
| Envio de vídeo | **Operacional** | Envio retomável, verificação real no worker, miniatura, limites do plano. |
| Prévia | **Operacional** | Canvas com reprodução e pausa, sincronizado com os vídeos de origem. |
| Linha do tempo | **Parcial** | Tela Dividida: início e fim por campo numérico e barra de "trechos usados". Sem arrastar, dividir, mover, duplicar ou ordenar clipes. Card Editorial: um único vídeo, sem corte. |
| Corte (trim) | **Parcial** | Só na Tela Dividida (início e fim de cada vídeo). Não existe no Card Editorial. |
| Dividir, mover, duplicar, reordenar clipes | **Ausente** | Não há modelo de vários clipes. |
| Recorte, zoom, posição | **Parcial** | Tela Dividida: zoom 1–3× e deslocamento por vídeo, sem distorção. Card Editorial: "preencher" ou "mostrar tudo". |
| Rotação, velocidade | **Ausente** | |
| Desfazer e refazer | **Ausente** | |
| Tela Dividida | **Operacional (só vertical)** | Superior e inferior com proporção 50/50, 60/40 ou 40/60, troca de posição, zoom e recorte independentes. Áudio: superior, inferior, mistura ou mudo, com volumes. Três modos de duração. Testes reais: 6. Lado a lado e picture-in-picture **ausentes**. |
| Card Editorial | **Operacional** | Avatar, nome, @, manchete acima do vídeo, estilo, fundo, marca-d'água (@ ou logo, posição, opacidade), formatos vertical, 4:5 e 1:1, exporta PNG/JPEG/MP4. Bordas e "templates reutilizáveis" **ausentes**: só existe duplicar card. |
| Legendas automáticas | **Ausente** | Nenhum serviço de transcrição integrado. A tarefa "Whisper no navegador" nunca foi iniciada. |
| Texto livre sobre o vídeo | **Ausente** | Só a manchete do Card Editorial. |
| Marca-d'água | **Parcial** | Só no Card Editorial e só na posição inferior. Não é salva por workspace. |
| Áudio | **Parcial** | Tela Dividida: escolha da faixa, volumes e mistura em AAC. Música de fundo, fade e corte de áudio **ausentes**. O texto da tela já diz "Música de fundo: em breve". |
| Filtros e ajustes | **Ausente** | |
| Formatos (9:16, 4:5, 1:1, 16:9) | **Parcial** | Card Editorial: 9:16, 4:5 e 1:1. Tela Dividida: só 9:16. 16:9 em nenhum. Área segura dos Reels: só no Card Editorial (v2). |
| Templates de edição | **Ausente** | A tela "Templates" do menu trata de padrões de publicação (legenda e hashtags), não de edição. |
| Edição em lote | **Ausente** | Tarefa "edição em massa" nunca iniciada. |
| Exportação MP4 | **Operacional** | Navegador, 1080p, 30 fps, com barra de progresso. Resolução e qualidade **não configuráveis**. |
| Salvar na Biblioteca | **Operacional** | |
| Enviar ao Composer | **Parcial** | Card Editorial: "Agendar" abre Criar publicação com o vídeo já escolhido. Tela Dividida: só leva à Biblioteca. |
| Salvar, autosave, reabrir, duplicar, excluir | **Operacional (por editor), com uma lacuna** | Tela Dividida com autosave. Card Editorial com botão salvar, duplicar e excluir. Na Tela Dividida, duplicar e excluir existem no banco e nas ações do servidor, mas **não há botão na tela** (lacuna encontrada nesta auditoria; não alterada, fora do escopo da Fase 1). |
| Isolamento por workspace | **Operacional** | RLS nas duas tabelas e storage com caminho por workspace. Testado. |

Nada foi classificado como **simulado**. A política até aqui foi não criar controles sem efeito; a única menção a um recurso inexistente é o texto "em breve" da música de fundo.

## Leitura crítica (interpretação)

O pedido do Studio AI 3.0 (linha do tempo de vários clipes, texto, filtros, legendas por IA, áudio com música, 16:9, templates, lote) é, na prática, **um editor novo** construído ao lado dos dois atuais. Três decisões definem todo o resto e não podem ser tomadas só por inferência:

1. **Onde renderizar.**
   - No navegador (atual): custo zero de servidor e mesmas funções na prévia e no arquivo. Exige a aba aberta; o lote fica limitado ao computador da pessoa.
   - No worker com ffmpeg: o lote roda em segundo plano, mas exige servidor com CPU e RAM proporcionais. Hoje o worker é dimensionado só para análise (~1 GB). Também cria o risco de a prévia (canvas) e o arquivo (ffmpeg) divergirem.
2. **Transcrição.**
   - Serviço pago no servidor (ex.: OpenAI, Deepgram, AssemblyAI): custo por minuto, chave no backend, envio do áudio a terceiro, o que pede aviso de privacidade (LGPD).
   - Whisper no navegador: sem custo nem envio a terceiros, mas exige baixar um modelo de dezenas a centenas de MB, é lento em computador comum e tem qualidade inferior em pt-BR com modelos pequenos.
3. **Escopo da primeira entrega.** As 4 fases somam várias semanas de trabalho. Cada fase precisa de migration (só local; produção depende de autorização) e de testes de renderização real.

## Decisões tomadas (2026-12-04)

| Ponto | Decisão |
|---|---|
| Renderização | No navegador. O lote será uma fila no navegador (Fase 4). |
| Transcrição | OpenAI Whisper API, na Fase 3. Exige chave no servidor e aviso de privacidade (LGPD). |
| Escopo | Fase 1 primeiro, com PR próprio, validada com vídeos reais antes da Fase 2. |

O resultado da Fase 1 está em [FASE1_EDITOR.md](FASE1_EDITOR.md).
