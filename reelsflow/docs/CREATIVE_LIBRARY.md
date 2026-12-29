# Zellon AI — Creative Library V1.0

Biblioteca criativa compartilhada pelos quatro editores (Editor de vídeo/Studio, Auto Clips, Tela Dividida e Card Editorial).

## O que existe

| Item | Quantidade | Onde |
|---|---|---|
| Famílias de fontes (OFL 1.1, acentos do português verificados glifo a glifo) | 15 | `packages/domain/src/studio/fonts.ts`, `apps/web/public/fonts/studio/` |
| Filtros (5 categorias × 6) | 30 | `packages/domain/src/studio/color.ts` (`COLOR_PRESETS`, `FILTER_CATEGORIES`) |
| Ajustes de imagem | 15 | `COLOR_ADJUST_KEYS`: exposição, brilho, contraste, saturação, temperatura, matiz, vibração, realces, sombras, brancos, pretos, desbotar, vinheta, grão, nitidez |
| Painel de cor compartilhado | 1 | `apps/web/components/creative/look-panel.tsx` (miniaturas com o quadro atual, intensidade, antes/depois, restaurar ajustes, original, escopo) |
| Seletor de fontes compartilhado | 1 | `apps/web/components/creative/font-picker.tsx` (amostra "Ação já! Ótimo é você" na própria fonte) |
| Carregador de fontes compartilhado | 1 | `apps/web/lib/creative/fonts.ts` (sob demanda, com cache e nova tentativa) |

Categorias de filtros: Natural, Cinema, Retrô, Estilo, Preto e branco. Categorias de fontes: Sem serifa, Impacto, Com serifa, Manuscrita.

## Como cada editor usa

| Editor | Cor | Escopo | Fonte |
|---|---|---|---|
| Editor de vídeo (Studio) | `StudioClip.color` | trecho (clipe) selecionado ou "Aplicar ao vídeo completo" | textos e legendas (`FontPicker`) |
| Auto Clips | `color` em `buildClipProject` → cor do clipe no projeto Studio gerado | corte inteiro (todos os cortes do lote) | fonte da legenda |
| Tela Dividida | `ClipConfig.color` (superior/inferior) | metade escolhida ou "Aplicar às duas metades" | fonte da legenda |
| Card Editorial | `CardStyle.look` | somente a mídia (foto(s) ou vídeo); textos, avatar e fundo não recebem filtro | `CardStyle.headlineFont` (nome e @ continuam em Inter) |

## Garantias

- **Não destrutivo:** a mídia original nunca é alterada; a cor é um parâmetro do projeto (JSON) aplicado em cada quadro da prévia e da exportação. "Original" remove o filtro e os ajustes; "Restaurar ajustes" mantém o filtro e zera os ajustes.
- **Prévia = arquivo final:** prévia e exportação chamam a mesma função (`applyColorLut`) e o mesmo desenho de texto. Os testes `apps/web/e2e-render/creative.spec.ts` renderizam MP4/PNG reais e comparam com a função do domínio.
- **Compatibilidade:** os 6 filtros antigos e os 5 ajustes antigos geram exatamente os mesmos bytes de antes (teste de equivalência em `creative.test.ts`). Os ajustes novos só são gravados quando diferentes de zero; projetos antigos abrem sem mudança. Nenhuma migration foi necessária.
- **Tamanho no banco:** 60 clipes com os 15 ajustes somam cerca de 18 KB a mais no Studio (limite 60 000 bytes); na Tela Dividida as duas metades com cor ficam abaixo de 2,5 KB (limite 20 000). Ver `creative-size.test.ts`.

## Desempenho e consumo

- Todo o processamento roda no navegador do cliente (WebCodecs): **sem custo de servidor, sem egress adicional**.
- Fontes: subconjuntos latin em woff2 (424 KB no total para as 10 novas), baixados **só quando** o seletor abre ou a fonte é usada; ficam em cache do navegador.
- Filtros de cor puros usam tabelas pré-calculadas (custo por pixel constante). Vinheta, grão e nitidez têm um segundo passo por quadro: a exportação fica mais lenta quando usados.

## Licenças das fontes

Todas OFL 1.1. Um subconjunto é uma "versão modificada" pela OFL, que proíbe usar o Reserved Font Name em versões modificadas; por isso só entram como subconjunto famílias **sem** nome reservado, e Playfair Display (com nome reservado) é servida no arquivo original, sem modificação. Raleway, Lora, Dancing Script e Righteous foram descartadas por esse motivo. Detalhes, hashes e textos das licenças: `apps/web/public/fonts/studio/LICENSES.md` e `*-OFL.txt`.

## Limitações conhecidas

- Grão e nitidez são calculados na resolução de cada saída: o padrão do grão da prévia não é idêntico pixel a pixel ao do MP4 (mesmo tamanho relativo, valores diferentes); a cor média é igual.
- O grão usa células de ≈ 1/360 da largura do quadro porque ruído de 1 px é apagado pela compressão H.264; mesmo assim a compressão reduz parte da textura.
- Card Editorial: nome e @ continuam em Inter; emoji usam a fonte de emoji do sistema.
- Auto Clips aplica a mesma cor a todos os cortes do lote; o ajuste por trecho é feito depois no Editor de vídeo.

---

# Creative Library V2.0

Evolução sobre a V1.0 (as 15 fontes, 30 filtros e 15 ajustes continuam iguais; projetos antigos abrem e exportam
idênticos — os campos novos são opcionais e só são gravados quando usados).

## O que entrou

| Recurso | Quantidade | Onde mora | Observações |
|---|---|---|---|
| Animações de texto | 13 de entrada/saída + 2 contínuas (Flutuar, Pulso) | `packages/domain/src/studio/text.ts` (`textAnimState`), `apps/web/lib/studio/text-draw.ts` | Aparecer/Desaparecer, Deslizar (vertical e lateral), Zoom, Digitação, Revelar, Salto, Rotação suave, Desfoque, Expansão, Contração, Palavra por palavra, Letra por letra. Duração 0,1–4 s (limitada a metade do texto). |
| Estilos de legenda | 20 | `captions.ts` (`CAPTION_PRESETS`), `caption-draw.ts` | Personalizáveis: fonte (15), tamanho, cor, destaque, contorno (cor/espessura), sombra, tarja (cor/opacidade/cantos/só na palavra falada), posição, animação do bloco, palavra por palavra. |
| Transições | 15 | `advanced.ts` (`imageTransitionAt`, `heldSourceS`), `apps/web/lib/studio/transition-draw.ts` | Escurecer e Clarear são as originais (passagem por preto/branco). As outras 13 usam o último quadro do clipe que sai, congelado, enquanto o próximo entra. |
| Efeitos sonoros | 20 originais | `apps/web/public/sfx/*.wav`, `sfx.ts`, `apps/web/lib/studio/sfx-audio.ts` | Sintetizados por `scripts/creative/generate_sfx.py` (licença CC0, sem amostras de terceiros). Inserção no cursor, prévia, volume 0–200%, silenciar, mover, remover. |
| Biblioteca de músicas | infraestrutura; **0 faixas** | `sfx.ts` (`MUSIC_CATALOG`, `validateCatalog`) | Não há músicas autorizadas. O painel mostra o estado vazio e orienta a usar áudio próprio. Uma faixa só entra com licença (`original`/`cc0`/`commercial`), titular, referência da prova e arquivo hospedado em `/music/`. Limite: 30 faixas. |

## Disponibilidade por editor

| Recurso | Editor de vídeo (Studio) | Tela Dividida | Auto Clips | Card/Editorial |
|---|---|---|---|---|
| Animações de texto | sim | — | — | — |
| 20 estilos de legenda | sim (todas as personalizações) | sim (estilo + controles existentes) | sim (estilo + fonte) | — |
| Transições | sim | — | — | — |
| Efeitos sonoros | sim | — | — | — |
| Biblioteca de músicas | painel de Áudio (vazio) | — | — | — |

Motivo: a Tela Dividida tem um único plano contínuo (sem cortes entre clipes), o Auto Clips gera cortes
automáticos já com legenda, e o Card é uma peça estática/curta. Ferramentas incompatíveis não aparecem nesses editores.

## Garantias (testadas no MP4 real, `e2e-render/creative-v2.spec.ts`)

- **Prévia = arquivo final**: a mesma função desenha a prévia e a exportação. Diferença média medida entre
  prévia e quadro do MP4:
  - transições: até 1,34/255 (13 tipos × 3 quadros);
  - animações de texto: até 2,3/255 (15 animações × 4 instantes), contra 4,7–27/255 do texto sem animação (controle negativo);
  - legendas: até 5/255 (20 estilos × 3 instantes).
- **Transições não mudam duração nem áudio**: duração idêntica à do corte seco e áudio AAC presente.
- **Efeitos sonoros sincronizados**: início medido no MP4 a menos de 0,3 ms da posição escolhida. Volume de 50% dá
  metade do pico. Efeito silenciado fica fora. O limitador mantém o pico em −1 dBFS.
- **Projetos antigos**: textos com fade/rise/pop usam a mesma curva da V1. Os 5 estilos de legenda originais não
  ganharam campos novos. Preto/branco seguem o caminho original.

## Limitações conhecidas

- Nas 13 transições de imagem, o clipe que sai fica **parado** (quadro congelado) durante a transição. Não há
  sobreposição de dois vídeos em movimento, para manter a duração e o áudio intactos.
- Na prévia, o quadro congelado é pré-carregado por um vídeo oculto. Até ele carregar, a prévia passa pelo preto;
  o arquivo final não depende disso. A prévia guarda até 24 quadros congelados.
- O desfoque (transição e texto) depende de `ctx.filter`. Sem suporte (Safari antigo), a transição vira dissolver e
  o texto aparece sem desfoque.
- Na prévia, os efeitos sonoros seguem o relógio de áudio do navegador; na exportação, a posição é exata por amostra.
- Aplausos e risada são sintéticos (sem gravação real). A qualidade subjetiva não foi avaliada por ouvido humano.
- Sem catálogo de músicas até existirem faixas com direitos comprovados.

## Desempenho e custo

- Nenhuma API, serviço ou dependência paga nova. Tudo roda no navegador.
- Os efeitos somam 2,1 MB no repositório (WAV). Cada efeito é baixado só quando é ouvido, inserido ou exportado,
  e fica em cache na sessão. O custo de egress é desprezível dentro do plano atual da Vercel.
- Nada é gravado no Supabase além de poucos bytes no JSON do projeto (`config.sfx`, campos opcionais). Não há
  migration: o banco guarda o JSON, e as regras de mídia da migration 47 seguem valendo (efeitos não são mídia do cliente).
- Fase A (validação V1.0): a nitidez foi reescrita sem alocação por linha (resultado idêntico byte a byte). Em
  aparelho lento (cor > 22 ms/quadro), a prévia em reprodução passa a 360 px; pausada continua em tamanho total.

## Reversão

Cada fase é um commit isolado em `claude/zellon-estabilizacao`. Para voltar, use `git revert <commit>` e faça um novo
deploy da homologação. Os projetos salvos com campos V2 continuam abrindo na V1: os campos desconhecidos são
ignorados pela normalização. Um texto com animação nova cai em "nenhuma", uma transição nova vira corte seco, um
estilo novo vira "Clássico" e os efeitos sonoros somem da mistura.
