/**
 * M3 — desenho dos textos sobrepostos. UMA função para a prévia e para a exportação (mesmo layout, mesma fonte,
 * mesma animação), aplicada DEPOIS da cor do clipe (o texto não recebe o filtro).
 *
 * Fontes: OFL 1.1, servidas pelo app (public/fonts/studio, arquivos originais; Inter em public/fonts). A exportação
 * espera cada fonte usada carregar e FALHA com mensagem se alguma não carregar — nunca troca de fonte em silêncio.
 */
import { STUDIO_FONTS, layoutText, textAnimState, textFont, textsAt, type StudioFontId, type StudioText, type TextLayout } from "@reelsflow/domain";
import { ensureCardFonts } from "@/lib/editorial/fonts";

const FILES: Record<Exclude<StudioFontId, "inter">, { url: string; weight: string }> = {
  montserrat: { url: "/fonts/studio/Montserrat-wght.ttf", weight: "100 900" },
  bebas: { url: "/fonts/studio/BebasNeue-Regular.ttf", weight: "400" },
  anton: { url: "/fonts/studio/Anton-Regular.ttf", weight: "400" },
  playfair: { url: "/fonts/studio/PlayfairDisplay-wght.ttf", weight: "400 900" },
};
const loading = new Map<StudioFontId, Promise<void>>();

function loadFont(id: StudioFontId): Promise<void> {
  let p = loading.get(id);
  if (!p) {
    p = (async () => {
      if (id === "inter") return ensureCardFonts();
      const f = FILES[id];
      const face = new FontFace(STUDIO_FONTS[id].family, `url(${f.url}) format('truetype')`, { weight: f.weight, style: "normal" });
      document.fonts.add(face);
      await face.load();
    })().catch((e) => {
      loading.delete(id);
      throw e;
    });
    loading.set(id, p);
  }
  return p;
}

export class StudioFontError extends Error {}

/** Carrega e CONFERE as fontes dos textos (família + peso). Lança StudioFontError se alguma não estiver disponível. */
export async function ensureStudioFonts(texts: readonly StudioText[] | undefined): Promise<void> {
  if (typeof document === "undefined" || typeof FontFace === "undefined" || !texts?.length) return;
  const ids = [...new Set(texts.map((t) => t.font))];
  const results = await Promise.allSettled(ids.map(loadFont));
  const failed = ids.filter((_, i) => results[i]!.status === "rejected");
  if (failed.length) throw new StudioFontError(`A fonte ${failed.map((f) => STUDIO_FONTS[f].label).join(", ")} não carregou. Verifique a conexão e tente de novo.`);
  for (const t of texts) {
    if (!document.fonts.check(textFont(t, 40), t.text)) {
      throw new StudioFontError(`A fonte ${STUDIO_FONTS[t.font].label} (peso ${t.weight}) não está disponível.`);
    }
  }
}

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

export const canvasMeasure = (ctx: Ctx) => (s: string, font: string) => {
  ctx.font = font;
  return ctx.measureText(s).width;
};

function hexA(hex: string, a: number) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
}

function drawOne(ctx: Ctx, x: StudioText, L: TextLayout, W: number, H: number, st: { alpha: number; dy: number; scale: number }) {
  ctx.save();
  ctx.globalAlpha = st.alpha;
  const cx = x.x * W;
  const cy = x.y * H;
  ctx.translate(cx, cy + st.dy * H);
  ctx.scale(st.scale, st.scale);
  ctx.translate(-cx, -cy);
  if (x.box) {
    const r = L.fontPx * 0.2;
    ctx.fillStyle = hexA(x.box.color, x.box.opacity);
    ctx.beginPath();
    ctx.roundRect(L.box.x, L.box.y, L.box.w, L.box.h, r);
    ctx.fill();
  }
  ctx.font = L.font;
  ctx.textAlign = L.textAlign;
  ctx.textBaseline = "middle";
  if (x.shadow) {
    // sombra NÃO segue a transformação do canvas: converte para pixels do aparelho (prévia escalada = arquivo final)
    const m = ctx.getTransform();
    const k = Math.hypot(m.a, m.b);
    ctx.shadowColor = "rgba(0, 0, 0, 0.55)";
    ctx.shadowBlur = L.fontPx * 0.12 * k;
    ctx.shadowOffsetY = L.fontPx * 0.04 * k;
  }
  if (x.stroke) {
    ctx.lineJoin = "round";
    ctx.miterLimit = 2;
    // o traço é centrado no contorno; o preenchimento cobre a metade interna → largura visível = width × fonte
    ctx.lineWidth = x.stroke.width * L.fontPx * 2;
    ctx.strokeStyle = x.stroke.color;
    for (const l of L.lines) ctx.strokeText(l.text, l.x, l.y);
    ctx.shadowColor = "transparent"; // a sombra já saiu com o contorno
  }
  ctx.fillStyle = x.color;
  for (const l of L.lines) ctx.fillText(l.text, l.x, l.y);
  ctx.restore();
}

/** Desenha os textos ativos no instante t (tempo da timeline) num quadro W×H. Devolve quantos desenhou. */
export function drawTexts(ctx: Ctx, texts: readonly StudioText[] | undefined, t: number, W: number, H: number): number {
  const active = textsAt(texts, t);
  if (!active.length) return 0;
  const measure = canvasMeasure(ctx);
  let n = 0;
  for (const x of active) {
    const st = textAnimState(x, t);
    if (st.alpha <= 0) continue;
    drawOne(ctx, x, layoutText(x, W, H, measure), W, H, st);
    n++;
  }
  return n;
}

/** Texto (de cima para baixo nas camadas) cuja caixa contém o ponto, em px do quadro W×H. */
export function textAtPoint(ctx: Ctx, texts: readonly StudioText[] | undefined, t: number, px: number, py: number, W: number, H: number): string | null {
  const measure = canvasMeasure(ctx);
  const active = textsAt(texts, t);
  for (let i = active.length - 1; i >= 0; i--) {
    const b = layoutText(active[i]!, W, H, measure).box;
    if (px >= b.x && px <= b.x + b.w && py >= b.y && py <= b.y + b.h) return active[i]!.id;
  }
  return null;
}

/** Caixa do texto (sem animação), para desenhar a seleção na prévia. */
export function textBox(ctx: Ctx, x: StudioText, W: number, H: number) {
  return layoutText(x, W, H, canvasMeasure(ctx)).box;
}

/** Carrega e confere a fonte do estilo de legenda (mesma regra dos textos: nunca troca de fonte em silêncio). */
export async function ensureFontFor(font: StudioFontId, cssFont: string): Promise<void> {
  if (typeof document === "undefined" || typeof FontFace === "undefined") return;
  try {
    await loadFont(font);
  } catch {
    throw new StudioFontError(`A fonte ${STUDIO_FONTS[font].label} não carregou. Verifique a conexão e tente de novo.`);
  }
  if (!document.fonts.check(cssFont, "Aa")) throw new StudioFontError(`A fonte ${STUDIO_FONTS[font].label} não está disponível.`);
}
