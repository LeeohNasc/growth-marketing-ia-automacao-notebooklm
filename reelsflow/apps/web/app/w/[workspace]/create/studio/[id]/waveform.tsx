"use client";
import { useEffect, useRef } from "react";
import { waveformBars } from "@reelsflow/domain";
import type { WaveformResult } from "@/lib/studio/timeline-waveform";

export function Waveform({ result, inS, outS, muted = false }: { result?: WaveformResult; inS: number; outS: number; muted?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (result?.status !== "ready") return;
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const bars = waveformBars(result.envelope, inS, outS, 120);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = "#a78bfa";
    bars.forEach((peak, i) => {
      const h = peak > 0 ? Math.max(1, Math.round(peak * (canvas.height - 2))) : 0;
      if (h > 0) ctx.fillRect(i * 2, (canvas.height - h) / 2, 1.5, h);
    });
  }, [result, inS, outS]);
  if (result?.status !== "ready") {
    const message = result?.status === "no-audio" ? "Sem áudio" :
      result?.status === "too-long" ? "Áudio acima de 15 min" :
      result?.status === "unavailable" ? "Onda indisponível" : "Preparando áudio…";
    return <span className="block truncate px-1 text-[10px] leading-5 text-muted-foreground" title={message}>{message}</span>;
  }
  return <canvas ref={ref} width={240} height={20} role="img" aria-label={muted ? "Forma de onda do áudio original (clipe silenciado)" : "Forma de onda do áudio original, antes dos efeitos"}
    title="Picos do áudio original, antes do volume e dos efeitos" data-testid="audio-waveform" className="pointer-events-none block h-5 w-full rounded-sm bg-background/75" style={{ opacity: muted ? 0.45 : 1 }} />;
}
