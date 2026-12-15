# Studio Pro 1.0 — auditoria técnica e plano

Base auditada: branch `claude/zellon-redesign`, commit `f0d7439` (layout em altura total + modo foco, preservado).
Tudo abaixo foi conferido no código; o que depende de terceiros está marcado como **a confirmar**.

## 1. Como o editor funciona hoje

| Peça | Onde | Como |
|---|---|---|
| Modelo do projeto | `packages/domain/src/studio/timeline.ts` | `StudioConfig v1 = { clips[], music }`, JSON em `studio_projects.config` (limite de 60 KB, até 60 clipes, validado por gatilho no banco). Não destrutivo: cada clipe aponta para uma mídia da Biblioteca e guarda trecho, volume, mudo, zoom e posição. |
| Prévia | `create/studio/[id]/editor.tsx` | Canvas 2D: um `<video>` oculto por origem, relógio próprio em `requestAnimationFrame`, `coverCrop` do domínio para enquadrar. Áudio pelo próprio `<video>`. |
| Exportação | `lib/studio/render.ts` | **No navegador** (WebCodecs + mediabunny): cada quadro é desenhado em canvas 2D, convertido para I420 BT.709 em JS e codificado em H.264, 30 fps. O áudio é mixado em PCM (clipes × ganho + música × fade) e codificado em AAC 48 kHz, com WASM quando o navegador não tem AAC. Saída sempre 9:16 (1080×1920 ou 720×1280). |
| Armazenamento | `lib/split/library.ts`, bucket `media` | O MP4 exportado vira uma **mídia nova** na Biblioteca (limite de 50 MB por arquivo); o worker verifica e marca como `ready`. Os originais nunca são alterados. |
| Estado da exportação | RPCs `set_studio_render_state` / `attach_studio_render` | `draft → rendering → processing/ready/error`. Uma exportação interrompida é detectada como "stale" após 1 h. |
| IA (texto) | `lib/ai/server.ts` + migration 36 | Groq no servidor (chave nunca vai ao navegador), reserva/fechamento no banco (`ai_begin`/`ai_finish`) com trava, limites por usuário, workspace e global e orçamento diário em micro-dólares. **Não há fala→texto.** |
| Testes de exportação real | `e2e-render/studio.spec.ts` | Renderiza no Chromium e confere com ffprobe (codec, tamanho, duração), cor de pixel por instante e energia de áudio por frequência. É a base para validar cada módulo novo. |

Código compartilhado com outros editores:
- **Split** e **Studio** usam `lib/split/render.ts` (`PcmReader`, `canMixAudio`, `SplitRenderError`), `coverCrop` e `rgbaToI420Limited`.
- **Editorial** tem o próprio desenho de texto (`lib/editorial/draw.ts`) e a fonte Inter servida pelo app (`lib/editorial/fonts.ts`).
- Os três usam `StudioShell`; só o editor de vídeo usa o modo `fill`.

Regra do plano: mudanças **aditivas** nesses módulos comuns, cobertas pelos testes de Split e Editorial que já existem.

## 2. Matriz real

Legenda: **Existente** = funciona de ponta a ponta e tem teste de exportação real · **Parcial** = existe com limite ou defeito · **Ausente** = não há código · **Bloqueado** = depende de autorização, custo ou infraestrutura que não existe.

### Legendas automáticas
| Item | Estado | Observação |
|---|---|---|
| Transcrição real (fala→texto) | **Bloqueado** | Não há serviço STT integrado. Proposta: Groq Whisper no servidor, pela chave e pelo controle de cota que já existem. Precisa de autorização de consumo (ver §4). |
| PT-BR / EN / ES | Ausente | Depende do STT (o Whisper aceita os três). |
| Timestamps sincronizados | Ausente | O Whisper devolve segmentos e palavras com tempo (`verbose_json`). **A confirmar**: suporte a palavra por palavra no modelo escolhido. |
| Editor de transcrição | Ausente | — |
| Estilos, fonte, tamanho, cor e posição | Ausente | Só existe a fonte Inter servida localmente. |
| Prévia fiel + legenda gravada no MP4 | Ausente | Viável: o mesmo desenho em canvas na prévia e na exportação. |
| Falhas, limites e custos | **Parcial** | A infraestrutura de cota existe para texto; falta o recurso `transcribe` e o custo por segundo de áudio. |
| Persistência | Ausente | A transcrição não cabe no `config` (60 KB): precisa de tabela própria (migration **aditiva**). |

### Filtros e cor
| Item | Estado | Observação |
|---|---|---|
| Presets (Clean, Cinematic, Fashion, Vintage, P&B) | Ausente | — |
| Brilho, contraste, saturação, temperatura, exposição | Ausente | — |
| Intensidade e antes/depois | Ausente | — |
| Exportação idêntica | Ausente | Viável: a exportação já lê cada quadro em RGBA. A mesma função pura (tabela de cor no domínio) roda na prévia e na exportação. |

### Áudio
| Item | Estado | Observação |
|---|---|---|
| Volume por clipe (0–200%) | **Parcial** | Exporta certo, mas **a prévia não reproduz acima de 100%**: `HTMLMediaElement.volume` vai só até 1. É um defeito atual de prévia ≠ arquivo. |
| Silenciar clipe | Existente | Com teste de exportação. |
| Música de fundo + fade in/out | **Parcial** | Existe só para a música; também limitado a 100% na prévia. |
| Fade in/out por clipe | Ausente | — |
| Volume principal (master) | Ausente | — |
| Normalização de volume | Ausente | Viável: medir a loudness (LUFS, EBU R128) de cada origem no navegador e aplicar o ganho. |
| Sincronização | Existente | Relógio único na prévia; amostras alinhadas aos quadros na exportação (testado). |

### Texto sobreposto
| Item | Estado | Observação |
|---|---|---|
| Textos, fontes, estilos, posição, escala, contorno, sombra | Ausente | O Editorial desenha texto em canvas, mas para cards estáticos. Dá para reaproveitar a medição e a fonte. |
| Duração na linha do tempo | Ausente | Precisa de uma faixa nova na timeline. |

### Exportação
| Item | Estado | Observação |
|---|---|---|
| MP4 H.264 + AAC | Existente | Testado com ffprobe. |
| 720p / 1080p | Existente | Medido: 15 min de vídeo levam cerca de 21 min para exportar. |
| 9:16 | Existente | — |
| 1:1, 4:5, 16:9 | Ausente | `STUDIO_OUTPUT` é fixo. Viável parametrizando a saída. ⚠️ 16:9 **não** se qualifica como Reels/Shorts; serve para YouTube comum (o Composer já avisa "não vertical"). |
| Barra de progresso real | Existente | Quadros concluídos / total. |
| Falhas e cancelamento | Existente | Erros tipados, cancelamento e aviso ao fechar a aba durante a exportação. |
| Prévia = arquivo | **Parcial** | Imagem igual (mesmo `coverCrop`); áudio diverge acima de 100% (ver Áudio). |

### Arquitetura e segurança
| Item | Estado | Observação |
|---|---|---|
| Render pesado fora da interface | **Parcial** | Roda no navegador, assíncrono para a interface, sem custo de servidor. Um render no servidor (ffmpeg) está **bloqueado**: as Edge Functions não têm ffmpeg e não há worker de vídeo contratado. |
| Concorrência | **Parcial** | Uma exportação por projeto via `render_status`; para STT, a trava e o limite de concorrência de `ai_begin` podem ser reaproveitados. |
| Limites de tamanho e duração | Existente | 50 MB por arquivo, 15 min de projeto, 60 clipes, tamanho estimado verificado antes de exportar. |
| Idempotência e retries | **Parcial** | O upload gera uma mídia nova a cada exportação. Para STT: chave única por (mídia, idioma, hash do áudio), para não cobrar duas vezes. |
| Custo por workspace | **Parcial** | Já existe para a IA de texto; precisa ser estendido para segundos de áudio. |
| Isolamento por usuário/workspace | Existente | RLS em `studio_projects` e `media_assets`; o gatilho valida que as mídias citadas pertencem ao workspace. |
| API keys fora do navegador | Existente | Groq só no servidor. |
| Originais intocados | Existente | Modelo não destrutivo. |
| Mídia não confiável | **Parcial** | O tipo real é conferido pelos bytes iniciais (MP4/MOV/MP3/M4A); a decodificação roda no navegador da própria pessoa, isolada da conta dos outros. O áudio enviado ao STT precisa de validação no servidor: tamanho, duração, tipo, papel no workspace e cota. |

## 3. Plano técnico (módulos independentes, cada um com 3 níveis de teste)

Princípio: **uma função pura no domínio** define o resultado; a prévia e a exportação chamam a mesma função. Cada módulo só é declarado pronto depois de:
1. teste de interface na homologação;
2. reabrir o projeto e conferir a persistência;
3. exportação real conferida por ffprobe, pixel e/ou energia de áudio, em vídeos 9:16, 1:1 e 16:9, com e sem áudio.

O `StudioConfig` passa para **v2** com leitura retrocompatível (`normalizeStudio` converte projetos v1 com valores neutros), sem migração destrutiva.

| # | Módulo | Conteúdo | Dependências | Esforço |
|---|---|---|---|---|
| M0 | Áudio na prévia via Web Audio | `GainNode` por origem: volume até 200%, master, base para fades e normalização. Corrige o defeito atual de prévia ≠ arquivo. | nenhuma | 1–2 dias |
| M1 | Filtros e cor | Tabela de cor no domínio (exposição, brilho, contraste, temperatura, saturação + 5 presets × intensidade); prévia com comparação lado a lado; exportação aplica a mesma tabela no RGBA. Teste de pixel: exportado ≈ função do domínio (±2 níveis). | nenhuma | 3–4 dias |
| M2 | Áudio Pro | Fade in/out por clipe, master, normalização LUFS (medida no navegador e guardada no clipe), silenciar. Teste de energia e de loudness no arquivo. | M0 | 3 dias |
| M3 | Texto sobreposto | Faixa de texto na timeline (início/fim), fontes OFL servidas pelo app, cor, contorno, sombra, posição e escala por arrastar. O mesmo desenho na prévia e na exportação. | fontes OFL (sem custo) | 4–5 dias |
| M4 | Formatos 9:16 / 1:1 / 4:5 / 16:9 | Saída parametrizada; textos e legendas posicionados em coordenadas relativas; estimativa de tamanho por formato. | M3 (posicionamento) | 2 dias |
| M5 | Legendas automáticas | Extrai o áudio da origem no navegador (mono, AAC compacto) e envia para uma rota no servidor (auth, papel, tamanho e duração máximos, cota). A rota chama o Groq Whisper e grava em uma tabela nova por mídia + idioma (reutilizada em cortes e divisões, sem nova cobrança). Inclui editor de transcrição, estilos (Clássico, Caixa, Destaque da palavra) e legenda gravada no MP4. | **autorização de consumo** + **migration aditiva na homologação** | 6–8 dias |
| M6 | Interface e atalhos | Painéis, atalhos novos (T texto, C legenda), acessibilidade, celular. Feito junto com cada módulo, não no fim. | — | contínuo |

Total estimado: **19–24 dias de desenvolvimento** com os testes. Ordem proposta: M0 → M1 → M2 → M3 → M4 → M5. M5 pode andar em paralelo assim que for autorizado.

### Riscos principais
- **Desempenho da prévia com filtros**: processar pixel a pixel em JS no tamanho da prévia pode travar na reprodução. Mitigação, nesta ordem: buffer menor durante a reprodução; se não bastar, WebGL usando a **mesma** tabela de cor. Será medido antes de declarar pronto.
- **Tempo de exportação**: cada camada (cor, texto, legenda) adiciona trabalho por quadro; o aumento será medido e o aviso de duração ajustado.
- **Safari**: H.264 e AAC dependem do navegador; o caminho WASM já cobre o AAC. Filtros em JS não dependem de `ctx.filter`, que tem suporte irregular.
- **Custo do STT**: segundo a página de preços da Groq (**a confirmar no momento da autorização**), o `whisper-large-v3-turbo` custa cerca de US$ 0,04 por hora de áudio, com cobrança mínima de 10 s por pedido, e o plano gratuito tem limites por hora e por dia de segundos de áudio. O controle de orçamento diário existente passa a contar esse custo.
- **16:9** não é aceito como Reels/Shorts; a interface avisará antes de exportar.

## 4. Decisões que dependem do responsável
1. **Fala→texto:** autorizar o Groq Whisper com a chave da homologação (consumo real, mesmo que pequeno). A alternativa sem custo é Whisper no navegador: modelo de 40–150 MB baixado por quem usa, mais lento e com qualidade menor em PT-BR.
2. **Migration aditiva na homologação:** tabela `studio_transcripts` e recurso `transcribe` na cota. Nada é removido ou alterado em dados existentes.
3. **Fontes:** incluir 4–5 fontes de licença OFL (sem custo) servidas pelo próprio app.
