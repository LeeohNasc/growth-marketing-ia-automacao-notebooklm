import type { TransitionKind } from "@reelsflow/domain";

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
type Src = CanvasImageSource;

/** Suave nas duas pontas (prévia e arquivo final usam a mesma curva). */
const ease = (p: number) => {
  const x = Math.min(1, Math.max(0, p));
  return x * x * (3 - 2 * x);
};

/**
 * Transição de imagem (Creative Library V2): compõe o quadro congelado do clipe que sai (`held`) com o quadro atual
 * do clipe que entra (`incoming`), ambos do tamanho do quadro final (w×h, coordenadas do arquivo). p: 0 → 1.
 * Mesma função na prévia e na exportação. Sem quadro congelado (ainda carregando na prévia), passa pelo preto.
 */
export function drawTransition(ctx: Ctx, incoming: Src, held: Src | null, kind: TransitionKind, p: number, w: number, h: number) {
  const e = ease(p);
  const full = (src: Src) => ctx.drawImage(src, 0, 0, w, h);
  const m = ctx.getTransform();
  const dk = Math.hypot(m.a, m.b) || 1;
  ctx.save();
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, w, h);
  if (!held) {
    full(incoming);
    ctx.globalAlpha = 1 - e;
    ctx.fillRect(0, 0, w, h);
    ctx.restore();
    return;
  }
  const at = (src: Src, dx: number, dy: number, scale = 1, alpha = 1) => {
    if (alpha <= 0) return;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(w / 2 + dx, h / 2 + dy);
    ctx.scale(scale, scale);
    ctx.drawImage(src, -w / 2, -h / 2, w, h);
    ctx.restore();
  };
  switch (kind) {
    case "fade":
      if (p < 0.5) full(held);
      else full(incoming);
      ctx.globalAlpha = 1 - Math.abs(1 - 2 * e);
      ctx.fillRect(0, 0, w, h);
      break;
    case "slide_l":
      at(held, -e * w, 0);
      at(incoming, (1 - e) * w, 0);
      break;
    case "slide_r":
      at(held, e * w, 0);
      at(incoming, -(1 - e) * w, 0);
      break;
    case "slide_u":
      at(held, 0, -e * h);
      at(incoming, 0, (1 - e) * h);
      break;
    case "slide_d":
      at(held, 0, e * h);
      at(incoming, 0, -(1 - e) * h);
      break;
    case "zoom_in":
      full(incoming);
      at(held, 0, 0, 1 + 0.6 * e, 1 - e);
      break;
    case "zoom_out":
      full(held);
      at(incoming, 0, 0, 1.5 - 0.5 * e, e);
      break;
    case "blur": {
      const canBlur = typeof (ctx as { filter?: unknown }).filter === "string";
      const r = (1 - Math.abs(1 - 2 * e)) * 0.025 * Math.min(w, h) * dk;
      if (canBlur) {
        ctx.filter = r > 0.2 ? `blur(${r.toFixed(2)}px)` : "none";
        // sobra de borda do desfoque: um pouco maior que o quadro
        if (p < 0.5) at(held, 0, 0, 1.04);
        else at(incoming, 0, 0, 1.04);
        ctx.filter = "none";
      } else {
        full(held);
        ctx.globalAlpha = e;
        full(incoming);
      }
      break;
    }
    case "wipe_h":
      full(held);
      ctx.beginPath();
      ctx.rect(0, 0, w * e, h);
      ctx.clip();
      full(incoming);
      break;
    case "wipe_v":
      full(held);
      ctx.beginPath();
      ctx.rect(0, 0, w, h * e);
      ctx.clip();
      full(incoming);
      break;
    case "flash":
      full(held);
      ctx.globalAlpha = e;
      full(incoming);
      ctx.globalAlpha = Math.sin(Math.PI * e) * 0.85;
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, w, h);
      break;
    case "cinematic":
      at(held, 0, -0.12 * h * e);
      ctx.globalAlpha = 0.65 * e;
      ctx.fillRect(0, 0, w, h);
      ctx.globalAlpha = 1;
      at(incoming, 0, 0.3 * h * (1 - e), 1.08 - 0.08 * e, e);
      break;
    case "dissolve":
    default:
      full(held);
      ctx.globalAlpha = e;
      full(incoming);
      break;
  }
  ctx.restore();
}
