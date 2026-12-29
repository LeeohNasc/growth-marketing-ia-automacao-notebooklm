/**
 * M3 — desenho dos textos sobrepostos. UMA função para a prévia e para a exportação (mesmo layout, mesma fonte,
 * mesma animação), aplicada DEPOIS da cor do clipe (o texto não recebe o filtro).
 *
 * Fontes: as 15 da Creative Library (OFL 1.1, lib/creative/fonts.ts; Inter em public/fonts). A exportação
 * espera cada fonte usada carregar e FALHA com mensagem se alguma não carregar — nunca troca de fonte em silêncio.
 */
import { STUDIO_FONTS, layoutText, textAnimState, textFont, textsAt, type StudioFontId, type StudioText, type TextAnimState, type TextLayout } from "@reelsflow/domain";
import { loadFont as loadCreativeFont } from "@/lib/creative/fonts";

function loadFont(id: StudioFontId): Promise<void> {
  return loadCreativeFont(id);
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

function drawOne(ctx: Ctx, x: StudioText, L: TextLayout, W: number, H: number, st: TextAnimState) {
  ctx.save();
  ctx.globalAlpha = st.alpha;
  const cx = x.x * W;
  const cy = x.y * H;
  ctx.translate(cx + st.dx * W, cy + st.dy * H);
  if (st.rotate) ctx.rotate((st.rotate * Math.PI) / 180);
  ctx.scale(st.scale * st.scaleX, st.scale);
  ctx.translate(-cx, -cy);
  // sombra e desfoque NÃO seguem a transformação do canvas: converte para pixels do aparelho (prévia escalada = arquivo)
  const m = ctx.getTransform();
  const k = Math.hypot(m.a, m.b);
  if (st.reveal < 1) {
    ctx.beginPath();
    ctx.rect(L.box.x, L.box.y - L.fontPx, Math.max(0, L.box.w * st.reveal), L.box.h + L.fontPx * 2);
    ctx.clip();
  }
  if (st.blur > 0 && "filter" in ctx) ctx.filter = `blur(${(st.blur * L.fontPx * k).toFixed(2)}px)`;
  if (x.box) {
    const r = L.fontPx * 0.2;
    ctx.fillStyle = hexA(x.box.color, x.box.opacity);
    ctx.beginPath();
    ctx.roundRect(L.box.x, L.box.y, L.box.w, L.box.h, r);
    ctx.fill();
  }
  ctx.font = L.font;
  ctx.textBaseline = "middle";
  // peças a desenhar (texto inteiro = uma por linha). Mesma ordem da versão original: todos os contornos (com a
  // sombra) e depois todos os preenchimentos — o contorno de uma linha não cobre a anterior.
  const pieces: { str: string; px: number; py: number; alpha: number }[] = [];
  const prog = st.progress;
  if (!prog) {
    ctx.textAlign = L.textAlign;
    for (const l of L.lines) pieces.push({ str: l.text, px: l.x, py: l.y, alpha: 1 });
  } else {
    // digitação / letra por letra / palavra por palavra: a mesma quebra de linha do texto inteiro (nada "pula")
    ctx.textAlign = "left";
    const split = (t: string) => (prog.unit === "char" ? Array.from(t) : t.split(/(\s+)/).filter((v) => v.length));
    const isUnit = (u: string) => !/^\s+$/.test(u);
    const total = L.lines.reduce((n, l) => n + split(l.text).filter(isUnit).length, 0);
    const v = prog.p * total;
    let seen = 0;
    let done = false;
    for (const l of L.lines) {
      if (done) break;
      const left = L.textAlign === "center" ? l.x - l.w / 2 : L.textAlign === "right" ? l.x - l.w : l.x;
      let shown = "";
      for (const u of split(l.text)) {
        if (!isUnit(u)) {
          if (seen < v) shown += u;
          continue;
        }
        if (seen + 1 <= v + 1e-9) {
          shown += u;
          seen++;
          continue;
        }
        if (prog.soft && v - seen > 0) pieces.push({ str: u, px: left + ctx.measureText(shown).width, py: l.y, alpha: v - seen });
        done = true;
        break;
      }
      if (shown.trim()) pieces.push({ str: shown, px: left, py: l.y, alpha: 1 });
    }
  }
  if (x.shadow) {
    ctx.shadowColor = "rgba(0, 0, 0, 0.55)";
    ctx.shadowBlur = L.fontPx * 0.12 * k;
    ctx.shadowOffsetY = L.fontPx * 0.04 * k;
  }
  const base = ctx.globalAlpha;
  if (x.stroke) {
    ctx.lineJoin = "round";
    ctx.miterLimit = 2;
    // o traço é centrado no contorno; o preenchimento cobre a metade interna → largura visível = width × fonte
    ctx.lineWidth = x.stroke.width * L.fontPx * 2;
    ctx.strokeStyle = x.stroke.color;
    for (const q of pieces) {
      ctx.globalAlpha = base * q.alpha;
      ctx.strokeText(q.str, q.px, q.py);
    }
    ctx.shadowColor = "transparent"; // a sombra já saiu com o contorno
  }
  ctx.fillStyle = x.color;
  for (const q of pieces) {
    ctx.globalAlpha = base * q.alpha;
    ctx.fillText(q.str, q.px, q.py);
  }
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
