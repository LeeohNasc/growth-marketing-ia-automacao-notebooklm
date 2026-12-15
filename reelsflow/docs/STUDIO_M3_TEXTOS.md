# M3 — Textos sobrepostos: plano técnico

Status: **planejamento** (nada implementado). Preserva M0 (Web Audio), M1 (cor), M2 (áudio pro), o layout em altura
total e o modo foco.

## 1. Ponto de partida (verificado no código)

- Prévia e exportação já desenham em **Canvas 2D na resolução de saída** (1080×1920): prévia em
  `editor.tsx` (rAF → `drawImage` → LUT de cor num canvas de trabalho), exportação em `lib/studio/render.ts`
  (`VideoSample.draw` → `getImageData` → LUT → I420 → encoder). Isso permite **uma única função de desenho de texto**
  usada pelos dois caminhos — é a base da paridade prévia × MP4.
- O motor do Card Editorial (`packages/domain/src/editorial/layout.ts`) já tem `wrapText`/`ellipsize` com medidor
  injetado (`TextMeasurer`) e testes; será reaproveitado.
- Fontes: `public/fonts/` tem Inter (OFL 1.1) e Geist (OFL 1.1), carregadas via `FontFace` em `lib/editorial/fonts.ts`.
- Projeto salvo em `studio_projects.config` (jsonb, **limite de 60 KB** no banco, `version: 1`). Textos cabem sem
  migration; **nenhuma migration no M3**.

## 2. Modelo de dados (domain, `studio/text.ts`)

```ts
type StudioText = {
  id: string;
  text: string;            // ≤ 300 caracteres, até 6 linhas
  startS: number; endS: number;   // tempo da TIMELINE do projeto (não do arquivo de origem)
  x: number; y: number;    // centro, relativo 0..1 ao quadro de saída
  size: number;            // altura da fonte relativa ao lado MENOR do quadro (pronto para o M4)
  maxWidth: number;        // largura máxima relativa (quebra de linha)
  font: FontId; weight: 400 | 700 | 900; align: "left" | "center" | "right";
  color: string; stroke?: { color: string; width: number }; shadow?: boolean;
  box?: { color: string; opacity: number; pad: number };   // tarja atrás do texto
  fadeInS?: number; fadeOutS?: number;
};
StudioConfig.texts?: StudioText[]   // ≤ 20; ausente = projeto antigo inalterado
```

Regras puras (com testes): `layoutText(t, W, H, measure)` → linhas, caixas e posição em px; `textsAt(cfg, t)`;
`normalizeStudio` mantém, limita e descarta textos inválidos; quando a timeline encolhe (corte/remoção de clipe),
textos que começam depois do fim são **mantidos mas marcados fora do vídeo** (não apagados em silêncio); `version`
continua 1 (campo opcional).

## 3. Desenho (web, `lib/studio/text-draw.ts`)

`drawTexts(ctx, cfg, timelineS, W, H)` — mesma função na prévia e na exportação:
- prévia: chamada depois do `drawImage` do quadro já com cor (texto **não** recebe o filtro de cor);
- exportação: depois da LUT, `putImageData` → `drawTexts` → `getImageData` **só nos quadros com texto ativo**
  (custo extra limitado a esses quadros; meta ≤ 15% no tempo total com 3 textos).

## 4. Fontes (licença OFL verificada)

- Catálogo inicial de 4–5 famílias, todas OFL 1.1, servidas pelo próprio app (sem CDN externo):
  Inter (já presente) + candidatas a verificar: Montserrat, Bebas Neue, Anton, Playfair Display.
- Verificação **antes de adicionar cada uma**: baixar do repositório oficial do projeto (ou `google/fonts/ofl/...`),
  guardar o `OFL.txt` original ao lado do woff2, registrar origem, versão e "Reserved Font Name" num
  `public/fonts/LICENSES.md`. Fonte sem OFL confirmada não entra.
- Exportação **espera** `document.fonts.load()` de cada fonte usada e **falha com mensagem** se não carregar
  (nunca troca de fonte em silêncio). Teste: largura medida da fonte ≠ da fonte genérica.
- Emoji: fontes de emoji coloridas do sistema não são OFL e variam por aparelho. Proposta: permitir, mas avisar que o
  desenho segue o sistema de quem exporta; alternativa é embarcar Noto Color Emoji (OFL, ~10 MB) — **decisão sua**.

## 5. Interface

- Botão "Adicionar texto" no painel; lista de textos com seleção; faixa de texto na timeline (arrastar início/fim).
- Na prévia: selecionar, arrastar para mover, alça de escala; teclado (setas = 1%, Shift = 5%) para acessibilidade;
  guias de centro e de **área segura** (zonas cobertas pela interface do Reels/TikTok, alternável).
- Propriedades: texto (com contador), fonte, peso, tamanho, cor, contorno, sombra, tarja, alinhamento, fades.
- Desfazer/refazer e autosave já existentes; modo foco continua escondendo os painéis.

## 6. Testes e critérios de aceite

| Nível | O que prova | Critério |
|---|---|---|
| Domain | layout, quebra, limites, tempo, normalização, projeto antigo idêntico | 100% verde |
| Render real (Playwright) | o mesmo quadro desenhado pela prévia e pelo encoder | Δ por pixel na região do texto ≤ 6/255 (tolerância de compressão), posição ±2 px |
| Fonte | fonte certa embutida no MP4 | largura do texto renderizado bate com a medida da fonte (±2%) e ≠ fallback |
| Funcional E2E (homolog, conta B) | criar, mover, editar, reabrir, exportar | persistência OK, texto visível no MP4 baixado |
| Desempenho | prévia e exportação | prévia ≥ 55 fps com 10 textos; exportação ≤ +15% com 3 textos |
| Regressão | M0/M1/M2, layout, foco | suítes existentes verdes |

## 7. Riscos e pontos em aberto

1. **Paridade de antialiasing** entre o canvas da prévia (escalado por CSS) e o de exportação: comparar no canvas de
   saída (mesma resolução), não na tela.
2. **M5 depende do limite de 60 KB**: legendas editadas de vídeos longos (5 min ≈ 30–60 KB de JSON) podem não caber em
   `config`. Antes do M5 será preciso decidir entre aumentar o limite (migration) ou guardar legendas editadas numa
   tabela própria. Não afeta o M3.
3. **M4 (formatos)**: posições relativas e tamanho pelo lado menor evitam retrabalho, mas o texto pode cair fora da
   área útil em 16:9 — o M4 terá de reposicionar dentro da área segura.
4. Estimativa: **4–5 dias** com testes (sem mudança).
