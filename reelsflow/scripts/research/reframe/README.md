# Reenquadramento por rosto — PROTÓTIPO ISOLADO (V4 2.5)

**Status: experimental. NÃO integrado ao produto.** Nada aqui é importado pelo app, pelo worker ou pelo domínio.

## O que faz
`reframe.py` lê um vídeo, amostra 5 quadros/s reduzidos a 320 px, detecta rostos (YuNet via OpenCV), escolhe o alvo
(continuidade com o rosto anterior; senão o maior), suaviza o centro do recorte 9:16 (zona morta 4%, pan máximo
35% da largura/s, segura 1 s sem rosto e depois volta ao centro) e devolve o caminho do recorte.
`test_reframe.py` cobre a lógica de acompanhamento (5 testes, sem detector).

## Dependências (fora do repositório; nada é instalado no app)
- `opencv-python-headless` 5.1.0 e `numpy` (pip, numa venv local).
- Modelo `face_detection_yunet_2023mar.onnx` (opencv_zoo), 232 589 bytes,
  sha256 `8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4`. O modelo não é versionado aqui.

## Medições (contêiner de homologação, CPU x86, 1 processo) — 29/12/2026
| Vídeo | Amostras | Detector p50 / p95 | Tempo total | Vezes o tempo real | Memória máx. (RSS) |
|---|---|---|---|---|---|
| 1280×720, 41 s (sintético V4, sem rosto) | 207 | 3,2 / 5,9 ms | 2,4 s | 17× | 142 MB |
| 1920×1080, 60 s (padrão de teste, sem rosto) | 300 | 3,4 / 6,5 ms | 7,0 s | 8,5× | 176 MB |

O tempo total é dominado pela decodificação do vídeo, não pelo detector.

## O que NÃO foi validado (bloqueia a integração)
1. **Precisão:** nenhum vídeo com rostos humanos autorizados foi usado. Os dois vídeos acima não têm rostos
   (`frames_with_face = 0`); eles medem só desempenho e o comportamento de fallback (recorte central). A precisão
   em vídeo real (perfil, óculos, pouca luz, várias pessoas, troca de falante) é **desconhecida**.
2. **Licença:** a licença MIT do YuNet consta no repositório opencv_zoo, mas não foi conferida na fonte oficial
   nesta sessão; OpenCV é Apache-2.0. Conferir antes de qualquer uso comercial.
3. **Celulares reais:** não medido. No navegador seria preciso OpenCV.js/ONNX Runtime Web (vários MB) ou outro
   detector; a `FaceDetector` (Shape Detection API) do Chromium não existe no Linux e é experimental nas demais
   plataformas. Alternativa: rodar no worker (servidor), o que muda custo e arquitetura e exige decisão.
4. **Escolha do falante:** "rosto maior/contínuo" não é "quem está falando". Sem detecção de fala ativa, em
   entrevistas o recorte pode ficar no ouvinte.

## Critérios para integrar (proposta)
- ≥ 95% dos quadros com rosto visível corretamente enquadrados num conjunto de vídeos autorizados (≥ 10 vídeos,
  ≥ 3 pessoas diferentes, luz variada), revisado por pessoa;
- processamento < 1× o tempo real num Android intermediário real, memória < 300 MB;
- licenças confirmadas por escrito;
- o cliente vê e ajusta o caminho antes de exportar (nunca automático sem prévia).

O detector de voz Silero (scripts/research/vad) continua experimental até a validação com voz humana autorizada.
