"use client";

/**
 * V4 2.3 — remoção inteligente de silêncios (lacunas entre palavras reais da transcrição).
 * Prévia obrigatória: lista cada remoção (ouvir/desmarcar) antes de aplicar; aplicar é UMA operação de desfazer.
 */
import { useEffect, useMemo, useState } from "react";
import {
  SILENCE_MODES,
  SILENCE_MODE_LABEL,
  clipSpeed,
  planSilenceRemoval,
  silenceSettings,
  transcriptWords,
  type SilenceMode,
  type SilenceRemoval,
  type StudioClip,
  type TranscriptSegment,
  type TranscriptWord,
} from "@reelsflow/domain";
import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/input";

type Loader = { from: (t: string) => { select: (c: string) => { eq: (k: string, v: string) => { order: (k: string, o: { ascending: boolean }) => { limit: (n: number) => PromiseLike<{ data: unknown }> } } } } };
const fmt = (s: number) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, "0")}`;

export function SmartSilence({ supabase, clip, clipStartS, disabled, onSeek, onApply, audioSilence, onAnalyze }: {
  /** Liga a análise local de áudio (sem custo, no navegador); ausente quando já está ligada. */
  onAnalyze?: () => void;
  supabase: Loader;
  /** V4.1: silêncios medidos no áudio (origem). undefined = análise em andamento; null = indisponível. */
  audioSilence: readonly { from: number; to: number }[] | null | undefined;
  clip: StudioClip;
  clipStartS: number;
  disabled: boolean;
  onSeek: (t: number) => void;
  onApply: (removals: SilenceRemoval[]) => void;
}) {
  const [words, setWords] = useState<{ media: string; list: TranscriptWord[] | null; reason?: "none" | "old" } | null>(null);
  const [mode, setMode] = useState<SilenceMode>("equilibrado");
  const [custom, setCustom] = useState({ minGapS: 1, keepS: 0.25 });
  const [off, setOff] = useState<Set<string>>(new Set());

  useEffect(() => {
    let alive = true;
    void Promise.resolve(
      supabase.from("studio_transcripts").select("segments").eq("media_id", clip.mediaId).order("created_at", { ascending: false }).limit(5),
    ).then(
      ({ data }) => {
        if (!alive) return;
        // RLS: só transcrições do próprio workspace. Usa a mais recente COM tempos reais (pode haver uma antiga e uma nova).
        const rows = Array.isArray(data) ? (data as { segments?: unknown }[]) : [];
        const lists = rows.map((r) => (Array.isArray(r.segments) ? transcriptWords(r.segments as TranscriptSegment[]) : []));
        const list = lists.find((l) => l.length) ?? null;
        setWords({ media: clip.mediaId, list, reason: rows.some((r) => Array.isArray(r.segments) && r.segments.length) ? "old" : "none" });
      },
      () => alive && setWords({ media: clip.mediaId, list: null }),
    );
    return () => {
      alive = false;
    };
  }, [supabase, clip.mediaId]);

  // Só corta onde o áudio confirma silêncio (V4.1): sem a análise de áudio, não há plano.
  const plan = useMemo(() => (words?.list && audioSilence ? planSilenceRemoval(words.list, { inS: clip.inS, outS: clip.outS }, mode, custom, audioSilence) : null), [words, audioSilence, clip.inS, clip.outS, mode, custom]);
  const chosen = plan ? plan.removals.filter((r) => !off.has(`${r.from}`)) : [];
  const saved = chosen.reduce((a, r) => a + (r.to - r.from), 0) / clipSpeed(clip);
  const s = silenceSettings(mode, custom);

  if (!words || words.media !== clip.mediaId) return <p className="text-xs text-muted-foreground">Carregando a transcrição…</p>;
  if (!words.list)
    return (
      <p className="text-xs text-muted-foreground" data-testid="smart-silence-unavailable" data-reason={words.reason ?? "none"}>
        {words.reason === "old"
          ? "Remoção inteligente indisponível: a transcrição deste vídeo é anterior à V4 e não tem os tempos reais de cada palavra. Para usar, transcreva o vídeo de novo (consome a cota de transcrição). Sem esses tempos, a Zellon não estima cortes."
          : "Remoção inteligente indisponível: este vídeo ainda não tem transcrição. Transcreva pelo Auto Clips ou pela aba Legendas."}
        {" "}A análise de áudio abaixo continua disponível.
      </p>
    );
  if (audioSilence === undefined)
    return onAnalyze ? (
      <div className="grid gap-1 text-xs text-muted-foreground" data-testid="smart-silence-needs-audio">
        <p>Para confirmar os silêncios pelo áudio, analise o áudio deste vídeo (processamento local, sem custo).</p>
        <Button type="button" size="sm" variant="outline" onClick={onAnalyze}>Analisar áudio local</Button>
      </div>
    ) : <p className="text-xs text-muted-foreground" data-testid="smart-silence-waiting">Aguardando a análise de áudio para confirmar os silêncios…</p>;
  if (audioSilence === null)
    return <p className="text-xs text-muted-foreground" data-testid="smart-silence-unavailable" data-reason="audio">Remoção inteligente indisponível: não foi possível analisar o áudio deste vídeo neste navegador. Sem a confirmação pelo áudio, a Zellon não corta.</p>;
  return (
    <div className="grid gap-2 text-xs" data-testid="smart-silence">
      <label className="grid gap-1">
        Modo
        <NativeSelect aria-label="Modo de remoção de silêncios" value={mode} onChange={(e) => { setMode(e.target.value as SilenceMode); setOff(new Set()); }} disabled={disabled}>
          {SILENCE_MODES.map((m) => <option key={m} value={m}>{SILENCE_MODE_LABEL[m]}</option>)}
        </NativeSelect>
      </label>
      {mode === "personalizado" && (
        <div className="grid grid-cols-2 gap-2">
          <label className="grid gap-1">Pausa mínima (s)
            <input type="number" min={0.4} max={5} step={0.1} value={custom.minGapS} disabled={disabled} onChange={(e) => setCustom((c) => ({ ...c, minGapS: Number(e.target.value) }))} className="h-8 rounded-md border bg-background px-2" />
          </label>
          <label className="grid gap-1">Pausa preservada (s)
            <input type="number" min={0.05} max={1} step={0.05} value={custom.keepS} disabled={disabled} onChange={(e) => setCustom((c) => ({ ...c, keepS: Number(e.target.value) }))} className="h-8 rounded-md border bg-background px-2" />
          </label>
        </div>
      )}
      <p className="text-muted-foreground">
        Remove pausas a partir de {s.minGapS.toLocaleString("pt-BR")} s e mantém {s.keepS.toLocaleString("pt-BR")} s de pausa natural de cada lado. Usa os tempos das palavras e só corta onde o áudio confirma silêncio; nunca no meio de uma palavra.
        Pausas menores que o mínimo do modo ficam (pausas naturais). Som de fundo contínuo (música, ruído) impede a detecção.
      </p>
      {plan && plan.removals.length > 0 ? (
        <>
          <ul className="grid max-h-52 gap-1 overflow-auto" aria-label="Prévia das remoções">
            {plan.removals.map((r) => {
              const k = `${r.from}`;
              const t0 = clipStartS + (r.from - clip.inS) / clipSpeed(clip);
              return (
                <li key={k} className="flex items-center gap-2">
                  <input type="checkbox" checked={!off.has(k)} disabled={disabled} aria-label={`Remover a pausa de ${fmt(r.from)} a ${fmt(r.to)}`} onChange={(e) => setOff((o) => { const n = new Set(o); if (e.target.checked) n.delete(k); else n.add(k); return n; })} />
                  <Button type="button" size="sm" variant="ghost" onClick={() => onSeek(Math.max(0, t0 - 0.8))}>{fmt(r.from)} – {fmt(r.to)} ({(r.to - r.from).toFixed(1)} s)</Button>
                </li>
              );
            })}
          </ul>
          <Button type="button" size="sm" disabled={disabled || !chosen.length} data-testid="smart-silence-apply" onClick={() => { onApply(chosen); setOff(new Set()); }}>
            Remover {chosen.length} {chosen.length === 1 ? "pausa" : "pausas"} (−{saved.toFixed(1)} s)
          </Button>
          <p className="text-muted-foreground">Áudio, legendas, textos, efeitos sonoros e música acompanham. Use Desfazer para voltar tudo de uma vez.</p>
        </>
      ) : (
        <p data-testid="smart-silence-empty">Nenhuma pausa longa neste clipe para o modo escolhido.</p>
      )}
    </div>
  );
}
