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
