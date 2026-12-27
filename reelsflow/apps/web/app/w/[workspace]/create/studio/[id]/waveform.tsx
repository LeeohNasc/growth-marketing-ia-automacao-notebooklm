"use client";
import { useEffect, useRef, useState } from "react";
import { waveformBars } from "@reelsflow/domain";
import type { WaveformResult } from "@/lib/studio/timeline-waveform";

// Studio 5.0: barras espelhadas em turquesa, desenhadas na largura real do elemento (nítidas em telas de alta densidade).
const WAVE_COLOR = "#2dd4bf";
const CSS_H = 20;
const BAR_PITCH = 3; // px CSS por barra (2 de barra + 1 de espaço)

export function Waveform({ result, inS, outS, muted = false }: { result?: WaveformResult; inS: number; outS: number; muted?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [cssW, setCssW] = useState(240);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(([entry]) => {
      const w = Math.round(entry?.contentRect.width ?? 0);
      if (w > 0) setCssW(w);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [result?.status]);
  useEffect(() => {
    if (result?.status !== "ready") return;
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const dpr = Math.min(3, Math.max(1, typeof window === "undefined" ? 1 : window.devicePixelRatio || 1));
    const w = Math.max(24, cssW);
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(CSS_H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, CSS_H);
    const n = Math.max(8, Math.floor(w / BAR_PITCH));
    const bars = waveformBars(result.envelope, inS, outS, n);
    const mid = CSS_H / 2;
    // Linha central discreta: mostra a extensão do áudio mesmo nos trechos silenciosos.
    ctx.globalAlpha = 0.35;
    ctx.fillStyle = WAVE_COLOR;
    ctx.fillRect(0, mid - 0.5, w, 1);
    ctx.globalAlpha = 1;
    const pitch = w / bars.length;
    bars.forEach((peak, i) => {
      if (peak <= 0) return;
      const h = Math.max(1, peak * (CSS_H - 2));
      const x = i * pitch;
      const bw = Math.max(1, pitch - 1);
      ctx.beginPath();
      if (typeof ctx.roundRect === "function") ctx.roundRect(x, mid - h / 2, bw, h, Math.min(1, bw / 2));
      else ctx.rect(x, mid - h / 2, bw, h);
      ctx.fill();
    });
  }, [result, inS, outS, cssW]);
  if (result?.status !== "ready") {
    const message = result?.status === "no-audio" ? "Sem áudio" :
      result?.status === "too-long" ? "Áudio acima de 15 min" :
      result?.status === "unavailable" ? "Onda indisponível" : "Preparando áudio…";
    return <span className="block truncate px-1 text-[10px] leading-5 text-muted-foreground" title={message}>{message}</span>;
  }
  return <canvas ref={ref} width={240} height={CSS_H} role="img" aria-label={muted ? "Forma de onda do áudio original (clipe silenciado)" : "Forma de onda do áudio original, antes dos efeitos"}
    title="Picos do áudio original, antes do volume e dos efeitos" data-testid="audio-waveform" className="pointer-events-none block h-5 w-full rounded-sm bg-black/30" style={{ opacity: muted ? 0.4 : 1 }} />;
}
