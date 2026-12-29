# Intelligent Clipping Engine V4.0: auditoria técnica (29/12/2026)

Escopo: o que **já existe** no código (V1, V2, V3 e V3.1) e o que **falta** para os 5 itens da V4.0.
Fonte: leitura do código da branch `claude/zellon-estabilizacao` e a validação real do Auto Clips na homologação (seção 7).
Nada da V4.0 foi implementado nesta etapa.

Convenções: **Fato** = verificado no código ou em teste; **Hipótese** = não medido.

## 0. Base reaproveitável (fato)

| Peça | Onde | Serve para a V4.0 |
|---|---|---|
| Transcrição Whisper (Groq), cache por sha256, cota e custo registrados | `api/studio/transcribe`, `domain/studio/transcript.ts` | Entrada de legendas, silêncios e cortes |
| Cortes heurísticos + IA (validação dos tempos, encaixe em frases) | `domain/studio/clips.ts`, `api/studio/clips` | Já entrega candidatos com nota e motivo |
| Corte → projeto do Studio, não destrutivo (mesma mídia, in/out) | `domain/studio/clip-project.ts` (`buildClipProject`) | Ponto único de integração com a linha do tempo |
| Clipe com `zoom`, `offsetX` e `offsetY` | `domain/studio/timeline.ts` | O reenquadramento já tem onde gravar o resultado |
| Legendas: trechos legíveis, 20 estilos, 4 animações, fontes OFL, SRT/VTT, edição por trecho, tradução | `domain/studio/captions.ts`, `captions-panel.tsx` | Legendas inteligentes partem daqui |
| Renderização no navegador (WebCodecs + mediabunny); prévia = exportação | `lib/studio-render*` | Qualquer recurso novo precisa entrar nas mesmas funções puras |
| Linha do tempo V3/V3.1: faixas, marcadores, encaixe, faixa de música redimensionável | `timeline.tsx`, `timeline-tools.ts` | Silêncios removidos viram clipes separados nela |
| Análise de áudio local (loudness, picos, ducking) | `domain/studio/audio.ts`, `waveform.ts` | Base de energia para silêncios (com os limites da seção 2) |
| Destinos com altura de legenda | `CLIP_DESTINATION_SPEC` | Início das margens de segurança |
| Revisão de palavras sensíveis na legenda (V3.1, nesta etapa) | `domain/studio/caption-safety.ts` | Pré-requisito de "legenda inteligente" segura |

## 1. Reenquadramento inteligente

- **Existe (fato):**
  - 9:16 com recorte central e controle manual "Enquadramento" (`offsetX` de −1 a 1), usado na validação real (0,3);
  - `zoom` e `offsetY` por clipe no Studio.
- **Falta:**
  - Detecção do assunto (rosto ou pessoa). Não há FaceDetector, MediaPipe nem modelo no código.
  - Trajetória suavizada ao longo do corte: hoje o enquadramento é **um valor fixo por clipe**. Acompanhar movimento exige keyframes de `offsetX`/`offsetY` no domínio e no renderizador.
  - Corte de cena, para reiniciar a trajetória em cada plano.
- **Decisão técnica pendente (hipótese):**
  - local (MediaPipe Face Detector em WASM, cerca de 0,2–3 MB de modelo + runtime; custo zero por uso);
  - ou servidor (custo por minuto).
  - Medir antes, como foi feito com o Silero: precisão em vídeo humano real autorizado e tempo/memória em celular médio.
- **Risco:** o maior custo de engenharia da V4.0. Keyframes mudam o formato do projeto e exigem migração tolerante, sem quebrar projetos antigos.

## 2. Remoção inteligente de silêncios

- **Existe (fato):**
  - `clips.ts` mede "pausas longas" entre segmentos só como **sinal de nota** (peso 0,1);
  - a análise local de áudio mede loudness e picos.
- **Falta:**
  - Detector de fala/silêncio com fronteiras precisas.
  - Função pura "intervalos de fala → lista de clipes" (dividir um clipe em N com margem antes/depois, por exemplo 80–150 ms).
  - Prévia antes/depois e desfazer em um passo.
  - Regra para não cortar no meio de palavra (exige tempos por palavra, ver seção 3).
- **Evidência do estudo V3.1 (`VAD_STUDY_V31.md`):**
  - a energia sozinha marca música e ruído como fala (52% de falso positivo em música, 100% em ruído branco);
  - o Silero teve 99% / 0% no corpus **sintético**;
  - **não validado com voz humana real**; carga de cerca de 4,9 MB no navegador.
- **Bloqueio (mantido):** não implementar o Silero em definitivo antes de:
  - corpus humano real autorizado, com consentimento registrado;
  - medição no navegador (desktop e celular físico).
- **Alternativa mais barata e reversível:**
  - usar as lacunas entre **palavras** do Whisper como primeira versão. O custo extra é só pedir `timestamp_granularities[]=word`, sem novo serviço;
  - deixar o VAD local como refinamento.
  - **Hipótese**: precisa ser medida na Groq.

## 3. Legendas inteligentes

- **Existe (fato):**
  - quebra em trechos legíveis (até 84 caracteres e 5 s), 20 estilos, karaokê, animações, fontes;
  - posição por destino; edição, divisão e junção de trechos; SRT/VTT; tradução;
  - aviso de palavra sensível (novo).
- **Falta:**
  - **Tempos por palavra.** A transcrição pede `verbose_json` só com segmentos. Sem palavras, `segmentsToCues` **interpola** os tempos e o karaokê não destaca a palavra exata.
  - Ênfase automática de palavras-chave (cor/escala) a partir da transcrição.
  - Limite de linhas por destino (2 linhas em 9:16).
  - **Correção de erros de transcrição.** A validação real mostrou o problema: "forte" foi transcrito como palavrão e "corte" como "Codate". Hoje só há aviso para palavras sensíveis; erros neutros passam.
  - Revisão humana obrigatória antes da publicação automática.
- **Risco:** reputacional. A legenda vai **queimada** no MP4; um erro de transcrição publicado não se corrige depois.

## 4. Integração com a linha do tempo existente

- **Existe (fato, validado em homologação):**
  - o corte aprovado vira um projeto do Studio (`c44eb17f…`) com 1 clipe e 9 legendas na faixa;
  - nome e estilo editados no Studio foram gravados no banco.
- **Falta:**
  - `buildClipProject` gera **1 clipe**; silêncios removidos e reenquadramento por plano exigem N clipes e/ou keyframes.
  - Hoje o Auto Clips exporta direto: a exportação do Auto Clips e a do Studio partem do mesmo projeto, mas uma edição feita depois no Studio não atualiza o MP4 já salvo. Isso é esperado, mas precisa estar claro na interface.
  - Testes de ida e volta: projeto V4 aberto no Studio V3.1 sem perda, e projeto V3 aberto na V4.

## 5. Margens de segurança para redes sociais

- **Existe (fato):** `captionY` por destino (Reels 0,68; Shorts 0,70; TikTok 0,62; Feed 0,80). O próprio código diz que são "valores conservadores, não regras oficiais".
- **Falta:**
  - Guia visual de zona segura sobre a prévia (lados e base cobertos pela interface de cada app).
  - Aplicar a margem também a **textos** e **elementos**, não só à legenda.
  - Margem lateral da legenda por destino.
  - Aviso quando um elemento invade a zona.
- **Pendência de fato:** as zonas atuais não foram conferidas em aparelho físico com o app de cada rede. Isso fica no roteiro do celular, **não executado**.

## 6. Ordem recomendada (se aprovada)

1. Tempos por palavra na transcrição: medir custo e latência na homologação com o vídeo sintético; previsto ≈ US$ 0,0007 por minuto, a confirmar.
2. Legendas inteligentes sobre palavras reais, com revisão obrigatória.
3. Silêncios pelas lacunas entre palavras (sem VAD), em N clipes na linha do tempo.
4. Margens de segurança: guia visual e verificação.
5. Reenquadramento: protótipo isolado + medição, antes de entrar no produto.
6. VAD local (Silero) só depois do corpus humano autorizado e da medição no navegador.

## 7. Evidência da validação real do Auto Clips (homologação, 29/12/2026)

Ver `docs/TEST_STATUS.md`, seção "Auto Clips: jornada completa".

## 8. Implementação V4 (29/12/2026, homologação) — situação por etapa

Commits: `b771915` (2.1), `8e36315` (2.1 correção, 2.2–2.5). Deploy de homologação `dpl_AHhUcyNK1JBB2yqVfALgBC2eKbLj`
(rollback: promover `dpl_28HUewYefpbTfcCogzDoUfPrHEtN`). Nenhuma migration; nenhuma alteração em produção.

| Etapa | Situação | Evidência | Limitação |
|---|---|---|---|
| 2.1 Tempos por palavra | Implementada; medida 1× real | 1 job: 42 s faturados, 467 µ$, 1,5 s de latência; `wordTimes=real`; cache por sha256 mantido; transcrições antigas marcadas "estimados" | Provedor devolve palavras contíguas: pausas < ~0,8 s somem e as longas ficam ~0,4 s menores. Correção da atribuição palavra→trecho validada por teste com o caso real, **não** por nova transcrição: limite total do ambiente (600 s, 568 usados) recusou o teste com 429 antes de qualquer cobrança |
| 2.2 Legendas inteligentes | Implementada | karaokê usa tempos reais; destaque opcional; quebra equilibrada; glossário do cliente sugere correções (aplicar mantém tempos); revisão de palavras sensíveis (V3.1); confirmação obrigatória do texto antes de exportar/gerar quando a legenda é automática; homologação: "gerar" bloqueado até confirmar | Sugestões só por glossário + semelhança de grafia (não por IA); destaque é heurístico. Agendamento/publicação não foram alterados |
| 2.3 Silêncios | Implementada | 4 modos; prévia com ouvir/desmarcar; homologação: equilibrado = 2 pausas (−2,6 s), cortes dentro das pausas reais; aplicar 1→3 clipes; desfazer/refazer ok | Depende de tempos reais (vídeos antigos: indisponível, sem estimativa). Pausas curtas não detectáveis (limitação 2.1) |
| 2.4 Zonas seguras | Implementada | guia por rede + alertas (texto, legenda, PiP, marca d'água); render/worker não referenciam o guia | Áreas **estimadas**, não oficiais; conferência em aparelho real pendente |
| 2.5 Reenquadramento | **Experimental, não integrado** | `scripts/research/reframe`: YuNet 3,4 ms/quadro (p50, 320 px), 8,5× o tempo real em 1080p, 176 MB | Precisão em rostos humanos não medida (sem vídeo autorizado); licença do modelo e celulares reais não validados |

Silero/VAD continua experimental. Custo de IA da V4 até aqui: **467 µ$ (US$ 0,000467)** de US$ 0,01.

## 9. V4.1 (29/12/2026, homologação)

Commit `b3bec09`; deploy `dpl_CYgwvaH5BqFDQSz32x5KthK5rWNz` (rollback: promover `dpl_AHhUcyNK1JBB2yqVfALgBC2eKbLj`).

**Validação da transcrição por palavra (real).** Vídeo de 26,66 s (trecho do vídeo sintético, a partir de 14,6 s) para
caber no saldo do ambiente sem alterar cota: 27 s faturados, **300 µ$**, 1,5 s de latência; teto total 595/600 s;
nenhuma configuração alterada (nada a restaurar). Contra o roteiro: as 6 frases começam e terminam a ±0,10 s;
"som." termina em 12,26 s (real 12,21; antes da correção, 3,7 s de erro); 42/42 palavras com tempo nas legendas,
0 fora da fala. Custo de IA total da V4: **767 µ$** de 10 000 µ$.

**Pausas (áudio + palavras).** Pausas medidas pelo envelope de áudio erram ≤ 0,05 s (palavras: até 0,18 s). Na
transcrição antiga (palavra "som." perdida), só por palavras havia 1 corte sobre fala em cada modo; com a
confirmação pelo áudio, 0 nos dois vídeos e em todos os modos. Limitação: o limiar (pico ≤ 0,02) vale para áudio
limpo; com ruído ou música de fundo contínuos, nenhum silêncio é detectado (não corta). Sem validação com voz humana.

**Demais itens.** Legenda ajustada à rede (Auto Clips automático pelo destino; Studio em um clique); teste
automatizado da confirmação no Auto Clips; projetos antigos mantêm a quebra de linha original (`balance` opcional);
aviso de transcrição antiga; toque no celular ≥ 44 px (legenda curta, silenciar, blocos).

**Reenquadramento.** Licença MIT do YuNet confirmada na fonte oficial; termos dos dados de treino, vídeos humanos
autorizados, celulares reais e identificação do falante continuam pendentes. Continua protótipo isolado.
