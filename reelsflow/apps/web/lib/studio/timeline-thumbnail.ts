/** Miniatura real de uma origem já carregada (URL blob), sem outro download ou upload. */
export async function timelineThumbnail(url: string, signal: AbortSignal): Promise<string | null> {
  if (signal.aborted || !url.startsWith("blob:")) return null;
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.preload = "auto";
  try {
    return await new Promise<string | null>((resolve) => {
      let finished = false;
      const finish = (value: string | null) => {
        if (finished) return;
        finished = true;
        clearTimeout(timeout);
        signal.removeEventListener("abort", cancel);
        video.removeEventListener("loadeddata", draw);
        video.removeEventListener("error", cancel);
        resolve(value);
      };
      const cancel = () => finish(null);
      const draw = () => {
        try {
          if (!video.videoWidth || !video.videoHeight) return finish(null);
          const canvas = document.createElement("canvas");
          const scale = Math.min(1, 128 / Math.max(video.videoWidth, video.videoHeight));
          canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
          canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
          const ctx = canvas.getContext("2d");
          if (!ctx) return finish(null);
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
          finish(canvas.toDataURL("image/jpeg", 0.7));
        } catch { finish(null); }
      };
      const timeout = setTimeout(cancel, 4000);
      video.addEventListener("loadeddata", draw, { once: true });
      video.addEventListener("error", cancel, { once: true });
      signal.addEventListener("abort", cancel, { once: true });
      video.src = url;
      if (signal.aborted) cancel();
    });
  } finally {
    video.removeAttribute("src");
    video.load();
  }
}
