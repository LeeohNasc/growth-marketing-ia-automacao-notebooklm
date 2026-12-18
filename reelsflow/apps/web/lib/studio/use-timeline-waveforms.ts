"use client";
import { useEffect, useRef, useState } from "react";
import type { StudioSourceInfo } from "@reelsflow/domain";
import { decodeWaveform, type WaveformResult } from "./timeline-waveform";

type Source = { url: string; blob: Blob; info: StudioSourceInfo };
type Cached = { url: string; result: WaveformResult };

/** Sem download extra, sem persistência, uma fonte de cada vez. */
export function useTimelineWaveforms(sources: Record<string, Source>, ids: readonly string[], enabled: boolean, paused: boolean) {
  const [results, setResults] = useState<Record<string, Cached>>({});
  const cache = useRef(new Map<string, Cached>());
  const sourcesRef = useRef(sources);
  useEffect(() => { sourcesRef.current = sources; }, [sources]);
  const keys = JSON.stringify([...new Set(ids)].map((id) => [id, sources[id]?.url ?? ""]));
  useEffect(() => {
    const entries = JSON.parse(keys) as [string, string][];
    const needed = new Map(entries);
    for (const [id, entry] of cache.current) {
      if (needed.get(id) !== entry.url) cache.current.delete(id);
    }
    setResults(Object.fromEntries(cache.current));
    if (!enabled || paused) return;
    const controller = new AbortController();
    const work = async () => {
      for (const [id, url] of entries) {
        if (controller.signal.aborted) return;
        const source = sourcesRef.current[id];
        if (!source || !url || source.url !== url || cache.current.get(id)?.url === url) continue;
        try {
          const result = await decodeWaveform(source.blob, source.info, controller.signal);
          if (controller.signal.aborted) return;
          cache.current.set(id, { url, result });
          setResults(Object.fromEntries(cache.current));
        } catch {
          if (controller.signal.aborted) return;
          cache.current.set(id, { url, result: { status: "unavailable" } });
          setResults(Object.fromEntries(cache.current));
        }
      }
    };
    const delay = setTimeout(() => void work(), 350);
    return () => { clearTimeout(delay); controller.abort(); };
  }, [keys, enabled, paused]);
  return Object.fromEntries(ids.flatMap((id) => {
    const cached = results[id];
    return cached && cached.url === sources[id]?.url ? [[id, cached.result]] : [];
  })) as Record<string, WaveformResult>;
}
