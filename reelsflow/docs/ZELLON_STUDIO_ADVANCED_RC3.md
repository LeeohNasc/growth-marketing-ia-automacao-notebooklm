# Zellon AI — Studio Advanced RC3

Base: RC2 (árvore Git a6fcfb9d9b6ae7735efaa122d08aaef458ccdc4e). Escopo: editor de vídeo, sem APIs externas novas, migrations, planos, orçamento ou produção.

## Entrega
- Arraste na prévia: texto, enquadramento de vídeo, PiP e imagem livre. A imagem livre continua usando a referência de marca d'água já validada pelo banco; possui posição, rotação, tamanho, opacidade e intervalo de exibição.
- Vídeo principal: rotação, opacidade, velocidade 0,25–4×, congelamento interpolado na timeline (2 s inicial, duração editável), transição por preto/branco sem alterar o comprimento do projeto, e até 30 quadros-chave de zoom/posição/rotação/opacidade por clipe.
- A legenda acompanha o tempo do vídeo; congelamentos não reproduzem áudio. Alterar a velocidade também altera o tom (não é time stretch com correção de pitch). Textos mantêm as animações já existentes.
- Pausas: sugestões locais por picos PCM reais (≤2% durante ≥0,5 s), revisão e remoção manual com histórico. Não é um detector de fala por IA. Textos, música e PiP ficam ancorados ao tempo absoluto do projeto.
- Presets de formato, transformação, cor, velocidade e volume: até 20 por workspace no navegador, sem copiar arquivos; aplicar substitui os quadros-chave.
- Narração: gravação de até 60 s, revisão, conversão AAC/M4A local e envio pelo fluxo da Biblioteca. Usa a faixa de música, substituindo o áudio anterior somente ao confirmar; não há uma faixa separada de voice-over.
- Terceira trilha de vídeo PiP além da 2ª trilha PiP/tela dividida existente. Limite de 20 clipes de sobreposição distribuídos entre as duas trilhas; 3 vídeos simultâneos, com volume e posição independentes, em vez de trilhas ilimitadas. Mantém os controles de acesso aos mesmos IDs já validados.

## Limites e verificação
- Uma imagem livre por projeto, não uma coleção de imagens simultâneas; presets locais, não sincronizados. Limites do Supabase Free continuam os mesmos.
- O resultado do domínio foi 405/405; testes dirigidos em Chromium verificam MP4 real (velocidade, quadro congelado, transição, mistura, 3 trilhas e opacidade), controles e gravação/revisão com microfone simulado. O upload autenticado da narração e a sessão real do Studio não estão comprovados nesta rodada.
- Não considerar este RC como release comercial geral.

Validação dirigida final: 12/12 cenários de regressão/render/controles e 3/3 adicionais (texto animado, imagem livre com duração, opacidade interpolada por keyframes). Lint limpo nos 5 pacotes. Os testes de browser utilizam mídia sintética e, no microfone, dispositivo simulado; não publicam mídia nem chamam IA.
