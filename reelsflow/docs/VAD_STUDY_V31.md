# Estudo — detecção de voz local (Creative Studio V3.1)

**Pergunta:** a redução da música (V3) baixa a trilha sempre que o vídeo tem *qualquer* som. Dá para diferenciar fala, ruído e música localmente, sem API paga?

**Status:** só estudo. **Nada disto foi para o produto**: o Studio continua com a detecção por energia da V3.

## Método
- Corpus **sintético** e rotulado, 30 s por cenário, 16 kHz (`scripts/research/vad/corpus.py`):
  - fala: 5 frases em português geradas pelo espeak-ng (síntese por formantes) em 5 vozes;
  - música: acordes, melodia com vibrato na faixa da voz e bateria;
  - ruído: trânsito (ruído marrom modulado) e ruído branco;
  - misturas: fala + música e fala + ruído.
- Medição por quadros de 20 ms contra o rótulo (`scripts/research/vad/detect.py`), mesmo pós-processamento para todos (junta pausas < 0,35 s, descarta trechos < 0,15 s).
- Detectores comparados:
  - **A. Energia (atual)** — porta exata de `detectSoundRegions`.
  - **B. Heurística espectral** — energia na faixa da voz (300–3400 Hz), modulação silábica (3–8 Hz) e baixa planura espectral. Não usa modelo nem download.
  - **C. Silero VAD 6.3** — modelo ONNX (licença MIT, Silero Team), rodando no ONNX Runtime.

## Resultados (corpus sintético)

| Cenário | Energia (atual): fala achada / falso positivo | Espectral: fala achada / falso positivo | Silero: fala achada / falso positivo |
|---|---|---|---|
| Só fala | 100% / 0% | **68%** / 0% | 99% / 1% |
| Só música | — / **52%** | — / 0% | — / 0% |
| Ruído de trânsito | — / **44%** | — / 0% | — / 0% |
| Ruído branco | — / **100%** | — / 0% | — / 0% |
| Fala + música | 100% / 17% | 93% / 3% | 99% / 4% |
| Fala + ruído | 98% / 5% | 91% / 0% | 99% / 3% |

Tempo de processamento em CPU, medido em Python: energia 0,2 ms, espectral 1,7 ms e Silero 2,3 ms por segundo de áudio. Não foi medido no navegador.

## Leitura crítica
- **Fato (neste corpus):** a energia trata música e ruído como fala, o que confirma a limitação registrada na V3.
- **Fato (neste corpus):** o Silero separou fala de música e ruído sem perder fala.
- **Fato (neste corpus):** a heurística espectral perdeu 32% da fala limpa. Não serve como detector principal.
- **Limitação grave:**
  - a fala é **sintética** (espeak-ng); voz humana real, sotaques, risadas, canto e música com vocal não foram testados;
  - os limiares da heurística B foram ajustados neste mesmo corpus, então há risco de sobreajuste;
  - **nada aqui comprova o desempenho em vídeos reais.**
- **Custo do Silero no navegador:**
  - ONNX Runtime Web 1.20.1 (MIT): `ort-wasm-simd-threaded.wasm` tem 11,2 MB, ou 2,96 MB comprimido com gzip;
  - modelo: 2,2 MB, ou 1,94 MB com gzip;
  - total: **cerca de 4,9 MB transferidos na primeira vez em cada aparelho** (depois fica em cache), servidos pelo próprio domínio, sem terceiros;
  - sem custo de API; consome banda da Vercel.

## Recomendação
1. **Não trocar a detecção agora.** As evidências vêm só de material sintético.
2. Próximo passo, **que depende do fundador**: 10 a 20 trechos reais com consentimento (falas em PT-BR com música de fundo, ruído de rua, música com vocal), rodados com `detect.py` adaptado.
   - **Critério de adoção:** fala achada ≥ 95% e falso positivo ≤ 10% em música sem voz.
3. Se o Silero passar, implementar **sob demanda**: carregar só quando a redução estiver ligada, num Web Worker, mantendo a energia como alternativa se o carregamento falhar.
4. A mesma detecção de voz serve à Intelligent Clipping Engine (V4.0), para localizar trechos falados. Vale decidir as duas juntas.
