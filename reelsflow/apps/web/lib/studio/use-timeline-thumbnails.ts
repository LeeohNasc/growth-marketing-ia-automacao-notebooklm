"use client";
import { useEffect, useRef, useState } from "react";
import { timelineThumbnail } from "./timeline-thumbnail";

type Poster = { url: string; image: string | null };
/** Só fontes já carregadas, uma decodificação por vez, interrompida enquanto toca/exporta. */
export function useTimelineThumbnails(sources: Record<string, { url: string }>, ids: readonly string[], paused: boolean) {
  const [posters, setPosters] = useState<Record<string, Poster>>({});
  const cache = useRef(new Map<string, Poster>());
  const keys = JSON.stringify([...new Set(ids)].slice(0, 60).map((id) => [id, sources[id]?.url ?? ""]));
  useEffect(() => {
    const entries = JSON.parse(keys) as [string, string][];
    const needed = new Set(entries.map(([id]) => id));
    for (const id of cache.current.keys()) if (!needed.has(id)) cache.current.delete(id);
    if (paused) return;
    const controller = new AbortController();
    const work = async () => {
      for (const [id, url] of entries) {
        if (controller.signal.aborted) return;
        if (!url || cache.current.get(id)?.url === url) continue;
        const image = await timelineThumbnail(url, controller.signal);
        if (controller.signal.aborted) return;
        cache.current.set(id, { url, image });
        setPosters(Object.fromEntries(cache.current));
      }
    };
    // Não inicia decodificação durante o primeiro quadro da prévia.
    const timeout = setTimeout(() => void work(), 250);
    return () => { clearTimeout(timeout); controller.abort(); };
  }, [keys, paused]);
  return Object.fromEntries(ids.flatMap((id) => {
    const poster = posters[id];
    return poster?.image && poster.url === sources[id]?.url ? [[id, poster.image]] : [];
  })) as Record<string, string>;
}
