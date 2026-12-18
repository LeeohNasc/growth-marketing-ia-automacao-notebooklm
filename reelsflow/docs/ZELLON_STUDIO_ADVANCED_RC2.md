# Zellon AI — Studio Advanced RC2 (formas de onda)

Continuidade do Studio Advanced RC1 (checkpoint local `178a922`, preservado no PR #38). Escopo restrito ao editor de vídeo. Nenhuma API paga, migration, configuração de armazenamento, regra de autorização ou pipeline de exportação foi alterada.

## Entrega

- Controle **Ondas** na barra da timeline, desligado por padrão; quando ativado, amplia somente as faixas pertinentes e desenha envelopes de pico PCM do vídeo principal, da sobreposição e da música.
- A onda acompanha o trecho recortado da mídia original. Picos de todos os canais são agregados; a escala não é auto-normalizada. Clipes com áudio silenciado aparecem atenuados. A onda representa o original antes de volume, fades e demais efeitos, não o áudio final mixado.
- Usa os blobs já carregados, sem download adicional; processamento sequencial, cache em memória por mídia/URL e interrupção durante reprodução, exportação, desativação ou troca de fonte. Amostras e entradas são liberadas. Cada envelope ocupa até 72 KB (20 bins/s, 15 min por fonte), além de buffers temporários do decodificador.
- Estados explícitos para mídia sem áudio, indisponível e acima de 15 minutos. Não desenha ondas fictícias; o limite afeta apenas a visualização, não o upload, a edição ou a exportação.
- Nenhuma mudança de esquema do projeto, histórico, sincronização entre aparelhos, permissões ou persistência. Reabrir o editor deixa a visualização desligada.

## Validação local
- Typecheck e lint: 5 pacotes aprovados; build Next com credenciais fictícias.
- Domínio: 398/398 (4 testes novos de envelope, incluindo timestamps negativos, pico stereo, recorte e limite); conectores: 79/79; scripts: 7/7.
- A primeira execução do teste unitário detectou arredondamento de ponto flutuante no limite do bin; a correção foi testada. Uma regra de lint do React detectou atualização de ref durante render; movida para effect.
- Os testes de navegador usam o editor real com mídia sintética e backend simulado, por meio de Chromium headless instalado temporariamente fora do projeto. Não equivalem a E2E com conta real.

- Navegador: **9/9**, incluindo 8 cenários do workspace, ondas reais verificadas pelos pixels do canvas, ausência de áudio, sobreposição e música, alternância, mobile e regressão da sequência A → B → A com MP4 conferido.

## Limitações
- O limite de visualização de 15 min por fonte e o cache são escolhas conservadoras. Não medimos o consumo total do decodificador em origem de 15 min nem em aparelhos físicos.
- O envelope usa resolução de 50 ms e a prévia 120 barras; não é uma ferramenta de análise de cada amostra.
- Velocidade, transições, keyframes, rotação e opacidade ainda precisam de implementação e validação do motor de prévia/exportação.
- Nenhum deploy, merge, banco ou ambiente comercial alterado. Recomendação: validação na homologação antes da promoção.
