"use client";
import { paintTransformed, paintTransition } from "./transform-draw";
import { drawTransition } from "./transition-draw";
import { loadSfxPcm } from "./sfx-audio";
import { drawTexts, ensureStudioFonts } from "./text-draw";
import { drawCaptions, ensureCaptionFont } from "./caption-draw";
import { drawWatermark, type WatermarkImage } from "./watermark-draw";
import {
  ALL_FORMATS,
  AudioSample,
  AudioSampleSource,
  BlobSource,
  Input,
  Mp4OutputFormat,
  Output,
  QUALITY_HIGH,
  QUALITY_MEDIUM,
  VideoSample,
  VideoSampleSink,
  VideoSampleSource,
  canEncodeVideo,
  type InputAudioTrack,
  type InputVideoTrack,
} from "mediabunny";
import { canvasReader } from "@/lib/media/canvas-readback";
import { blobTarget } from "@/lib/media/blob-target";
import {
  BT709_LIMITED,
  STUDIO_OUTPUT,
  studioOutputSize,
  applyColorLut,
  buildColorLut,
  colorKey,
  clipDuration,
  clipSpeed, freezeLength, sourceAt, transformAt, transitionAt, imageTransitionAt, isImageTransition, outgoingSourceS,
  clipGain,
  clipGainAt,
  masterGain,
  PeakLimiter,
  clipStarts,
  musicGainAt,
  audibleSfx,
  trackMuted,
  musicWindow,
  rgbaToI420Limited,
  textsAt,
  totalDuration,
  validateStudio,
  type ColorLut,
  type StudioCaptions,
  type StudioConfig,
  captionAt,
  captionsOnTimeline,
  frameLayout,
  overlayEnd,
  overlayGainAt,
  type StudioSourceInfo,
} from "@reelsflow/domain";
import { PcmReader, SplitRenderError, canMixAudio, probeSplitSource } from "@/lib/split/render";

/**
 * Renderização do ARQUIVO FINAL do Studio (vários clipes em sequência + música), no navegador
 * (WebCodecs + mediabunny), com as MESMAS funções da prévia (`clipStarts`, `coverCrop`, `musicGainAt`).
 *  - vídeo: H.264 no formato do projeto (9:16, 1:1, 4:5, 16:9), 30 fps constantes, I420 BT.709 faixa limitada, faststart;
 *  - cor: a mesma tabela do domínio (`buildColorLut`/`applyColorLut`) que a prévia usa, aplicada no RGBA de cada quadro;
 *  - áudio: áudio de cada clipe × `clipGainAt` (volume, fade do clipe, normalização de loudness) + música ×
 *    volume × fade, somados, × volume geral, limitados a [-1, 1] e codificados em AAC 48 kHz estéreo
 *    (WASM quando o navegador não tem AAC). A prévia usa as mesmas funções de ganho.
 * Os arquivos de origem nunca são alterados.
 */
export { SplitRenderError as StudioRenderError };

export type StudioExportOptions = {
  /** Tamanho: 1920 = cheio (lado menor 1080 px), 1280 = reduzido (lado menor 720 px), no formato do projeto. */
  resolution?: 1920 | 1280;
  quality?: "high" | "medium";
  onProgress?: (p: number) => void;
  signal?: AbortSignal;
  /** M5: legendas gravadas no vídeo (burn-in), mapeadas pelos cortes com as mesmas funções da prévia. */
  captions?: StudioCaptions | null;
  /** Imagem da marca d'água (cfg.watermark), já decodificada; ausente = sem marca. */
  watermark?: WatermarkImage | null;
};

export type StudioRenderResult = { blob: Blob; thumbnail: Blob | null; durationS: number; hasAudio: boolean; width: number; height: number };

const RATE = 48_000;

export async function probeStudioSource(blob: Blob): Promise<StudioSourceInfo> {
  if (blob.size === 0) throw new SplitRenderError("empty", "O arquivo está vazio.");
  const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
  const hasVideo = Boolean(await input.getPrimaryVideoTrack().catch(() => null));
  if (hasVideo) {
    const i = await probeSplitSource(blob);
    return { durationS: i.durationS, hasAudio: i.hasAudio, width: i.width, height: i.height };
  }
  // Só áudio (MP3/M4A): serve como música. Largura/altura 0 = não pode ser clipe.
  const a = await input.getPrimaryAudioTrack().catch(() => null);
  if (!a) throw new SplitRenderError("no_media", "O arquivo não tem vídeo nem áudio legível (corrompido ou formato não suportado).");
  if (!(await a.canDecode())) throw new SplitRenderError("audio_codec", `Este navegador não decodifica esse áudio (${a.codec ?? "codec desconhecido"}). Use MP3 ou M4A (AAC).`);
  const durationS = await input.computeDuration();
  if (!(durationS > 0)) throw new SplitRenderError("duration", "Não foi possível ler a duração do áudio.");
  return { durationS, hasAudio: true, width: 0, height: 0 };
}

export async function renderStudioVideo(cfg: StudioConfig, blobs: Record<string, Blob>, opts: StudioExportOptions = {}): Promise<StudioRenderResult> {
  if (typeof VideoEncoder === "undefined") {
    throw new SplitRenderError("no_webcodecs", "Este navegador não consegue gerar vídeo. Use o Chrome, Edge ou Safari atualizados no computador.");
  }
  const { width: W, height: H } = studioOutputSize(cfg.format, opts.resolution === 1280 ? 1280 : 1920);
  if (!(await canEncodeVideo("avc", { width: W, height: H }))) {
    throw new SplitRenderError("no_encoder_size", `Este aparelho não codifica vídeo em ${W}×${H}. Escolha a resolução menor.`);
  }
  const fps = STUDIO_OUTPUT.fps;

  // ---------- origens (uma Input por mídia, mesmo se usada em vários clipes)
  const overlays = cfg.overlays ?? [];
  const ids = [...new Set([...cfg.clips.map((c) => c.mediaId), ...overlays.map((o) => o.mediaId), ...(cfg.music ? [cfg.music.mediaId] : [])])];
  const info: Record<string, StudioSourceInfo | null> = {};
  const inputs: Record<string, Input> = {};
  for (const id of ids) {
    const b = blobs[id];
    if (!b) {
      info[id] = null;
      continue;
    }
    info[id] = await probeStudioSource(b);
    inputs[id] = new Input({ source: new BlobSource(b), formats: ALL_FORMATS });
  }
  const blocking = validateStudio(cfg, info).filter((i) => i.blocking);
  if (blocking.length) throw new SplitRenderError("blocked", blocking.map((b) => b.message).join(" "));
  const capCues = opts.captions ? captionsOnTimeline(cfg, opts.captions) : [];
  const capStyle = opts.captions?.style;
  try {
    await ensureStudioFonts(cfg.texts);
    if (capCues.length && capStyle) await ensureCaptionFont(capStyle);
  } catch (e) {
    throw new SplitRenderError("font", e instanceof Error ? e.message : "Uma fonte dos textos não carregou.");
  }

  const total = totalDuration(cfg);
  const frames = Math.max(1, Math.round(total * fps));
  const starts = clipStarts(cfg);
  const vTracks: Record<string, InputVideoTrack> = {};
  const aTracks: Record<string, InputAudioTrack | null> = {};
  for (const id of ids) {
    // a música pode ser um arquivo só de áudio: faixa de vídeo só para as origens dos clipes
    if (cfg.clips.some((c) => c.mediaId === id) || overlays.some((o) => o.mediaId === id)) vTracks[id] = (await inputs[id]!.getPrimaryVideoTrack())!;
    aTracks[id] = info[id]!.hasAudio ? await inputs[id]!.getPrimaryAudioTrack() : null;
  }

  const clipHasAudio = cfg.clips.some((c) => aTracks[c.mediaId] && !freezeLength(c) && clipGain(c) > 0);
  const win = musicWindow(cfg);
  const musicTrack = cfg.music && win ? aTracks[cfg.music.mediaId] : null;
  // 2ª trilha: só o trecho dentro do vídeo final; amostras [início, fim) na linha do tempo
  const ovAudio = overlays
    .map((o) => ({ o, from: Math.round(o.startAtS * RATE), to: Math.round(Math.min(overlayEnd(o), total) * RATE), track: aTracks[o.mediaId] }))
    .filter((x) => x.track && x.to > x.from && !x.o.muted && x.o.volume > 0);
  // efeitos sonoros (V2): PCM dos arquivos do repositório, somado na posição exata da linha do tempo
  const sfxList = audibleSfx(cfg.sfx, total, trackMuted(cfg.audio, "sfx"));
  const sfxPcm = new Map(await Promise.all([...new Set(sfxList.map((x) => x.sfxId))].map(async (id) => [id, await loadSfxPcm(id)] as const)));
  const sfxMix = sfxList.map((x) => ({ from: Math.round(x.atS * RATE), pcm: sfxPcm.get(x.sfxId)!, g: x.volume }));
  const withAudio = clipHasAudio || Boolean(musicTrack && cfg.music!.volume > 0) || ovAudio.length > 0 || sfxMix.length > 0;
  if (withAudio && !(await canMixAudio())) {
    throw new SplitRenderError("no_aac_encoder", "Este navegador não gera áudio AAC. Use Chrome ou Edge no computador, ou o Safari.");
  }

  const sink = blobTarget();
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: "in-memory" }), target: sink.target });
  const video = new VideoSampleSource({ codec: "avc", bitrate: opts.quality === "medium" ? QUALITY_MEDIUM : QUALITY_HIGH, keyFrameInterval: 2 });
  output.addVideoTrack(video, { frameRate: fps });
  const audio = withAudio ? new AudioSampleSource({ codec: "aac", bitrate: 160_000 }) : null;
  if (audio) output.addAudioTrack(audio);

  await output.start();
  const abort = () => void output.cancel();
  opts.signal?.addEventListener("abort", abort, { once: true });

  // ---------- áudio: blocos contíguos; cada bloco é cortado nas fronteiras dos clipes
  const totalAudio = Math.round(total * RATE);
  const clipSampleStart = starts.map((s) => Math.round(s * RATE));
  let audioDone = 0;
  let clipReader: { index: number; reader: PcmReader | null } | null = null;
  const musicStart = win ? Math.round(win.from * RATE) : 0;
  const musicEnd = win ? Math.round(win.to * RATE) : 0;
  const musicReader = musicTrack && cfg.music ? new PcmReader(musicTrack, cfg.music.inS, cfg.music.outS, false) : null;

  const ovReaders = new Map<string, PcmReader>();
  const master = masterGain(cfg.audio);
  const limiter = new PeakLimiter(RATE);
  const pushAudio = async (target: number) => {
    if (!audio) return;
    while (audioDone < target) {
      const n = Math.min(RATE / 2, target - audioDone);
      const l = new Float32Array(n);
      const r = new Float32Array(n);
      // clipes
      let k = 0;
      while (k < n) {
        const at = audioDone + k;
        let idx = 0;
        while (idx + 1 < clipSampleStart.length && clipSampleStart[idx + 1]! <= at) idx++;
        const end = idx + 1 < clipSampleStart.length ? clipSampleStart[idx + 1]! : totalAudio;
        const len = Math.min(n - k, end - at);
        if (len <= 0) break;
        const c = cfg.clips[idx]!;
        if (!clipReader || clipReader.index !== idx) {
          const t = aTracks[c.mediaId];
          clipReader = { index: idx, reader: t && !freezeLength(c) && clipGain(c) > 0 ? new PcmReader(t, c.inS, c.outS, false, clipSpeed(c)) : null };
        }
        if (clipReader.reader) {
          const [a, b] = await clipReader.reader.read(len);
          const local0 = at - clipSampleStart[idx]!;
          for (let j = 0; j < len; j++) {
            const g = clipGainAt(cfg, c, (local0 + j) / RATE);
            l[k + j] = a[j]! * g;
            r[k + j] = b[j]! * g;
          }
        }
        k += len;
      }
      // música
      if (musicReader) {
        const from = Math.max(audioDone, musicStart);
        const to = Math.min(audioDone + n, musicEnd);
        if (to > from) {
          const [a, b] = await musicReader.read(to - from);
          for (let j = 0; j < to - from; j++) {
            const g = musicGainAt(cfg, (from + j) / RATE);
            l[from - audioDone + j]! += a[j]! * g;
            r[from - audioDone + j]! += b[j]! * g;
          }
        }
      }
      // 2ª trilha (PiP / tela dividida): soma o áudio do trecho ativo × volume × rampa
      const videoMuted = trackMuted(cfg.audio, "video");
      for (const x of ovAudio) {
        const from = Math.max(audioDone, x.from);
        const to = Math.min(audioDone + n, x.to);
        if (to <= from) continue;
        let rd = ovReaders.get(x.o.id);
        if (!rd) ovReaders.set(x.o.id, (rd = new PcmReader(x.track!, x.o.inS, x.o.outS, false)));
        const [a, b] = await rd.read(to - from);
        for (let j = 0; j < to - from; j++) {
          const g = videoMuted ? 0 : overlayGainAt(x.o, (from - x.from + j) / RATE);
          l[from - audioDone + j]! += a[j]! * g;
          r[from - audioDone + j]! += b[j]! * g;
        }
      }
      for (const x of sfxMix) {
        const from = Math.max(audioDone, x.from);
        const to = Math.min(audioDone + n, x.from + x.pcm.length, totalAudio);
        for (let at = from; at < to; at++) {
          const v = x.pcm[at - x.from]! * x.g;
          l[at - audioDone]! += v;
          r[at - audioDone]! += v;
        }
      }
      for (let j = 0; j < n; j++) {
        l[j]! *= master;
        r[j]! *= master;
      }
      // Limitador de pico (−1 dBFS, sem atraso): a soma clipe + música + 2ª trilha não satura nem sai do tempo.
      limiter.process(l, r);
      const data = new Float32Array(n * 2);
      data.set(l, 0);
      data.set(r, n);
      const s = new AudioSample({ data, format: "f32-planar", numberOfChannels: 2, sampleRate: RATE, timestamp: audioDone / RATE });
      await audio.add(s);
      s.close();
      audioDone += n;
    }
  };

  // Em erro/cancelamento, os iteradores de quadros abertos são encerrados (libera decodificadores e quadros em espera).
  let releaseIterators: () => Promise<void> = async () => {};
  try {
    const canvas = document.createElement("canvas");
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
    const readFrame = canvasReader(canvas, ctx, W, H);
    const yuv = new Uint8Array(W * H * 1.5);
    let thumbnail: Blob | null = null;
    const thumbAt = Math.min(frames - 1, fps);
    const luts = new Map<string, ColorLut | null>();
    const lutFor = (cl: (typeof cfg.clips)[number]) => {
      const k = colorKey(cl.color);
      if (!luts.has(k)) luts.set(k, buildColorLut(cl.color));
      return luts.get(k)!;
    };

    // Transições de imagem (V2): quadro congelado do clipe que sai (depois da cor, antes de sobreposições/textos)
    // e cópia do quadro do clipe que entra para compor. Só alocados se o projeto usa alguma.
    const usesImageTr = cfg.clips.some((cl, k) => k < cfg.clips.length - 1 && cl.transition && isImageTransition(cl.transition.kind));
    const mk = () => {
      const cv = document.createElement("canvas");
      cv.width = W;
      cv.height = H;
      return cv;
    };
    const held = usesImageTr ? mk() : null;
    const inc = usesImageTr ? mk() : null;
    // clipe que sai durante a transição (V3): iterador próprio sobre a sobra do original depois do corte
    let outCur: { index: number; iter: AsyncGenerator<VideoSample | null, void, unknown> } | null = null;
    const wmOn = Boolean(cfg.watermark && opts.watermark);
    // Quadro i → clipe e tempo da origem; um iterador por clipe (tempos crescentes dentro do clipe).
    const frameClip = (i: number) => {
      const t = i / fps;
      let idx = 0;
      while (idx + 1 < starts.length && starts[idx + 1]! <= t + 1e-9) idx++;
      return idx;
    };
    let cur: { index: number; iter: AsyncGenerator<VideoSample | null, void, unknown> } | null = null;
    // 2ª trilha: um iterador por clipe da sobreposição (quadros [primeiro, último] dentro do vídeo final)
    const ovFrames = overlays.map((o) => ({ o, first: Math.ceil(o.startAtS * fps - 1e-6), last: Math.min(frames, Math.ceil(overlayEnd(o) * fps - 1e-6)) - 1 }));
    const ovCur = new Map<number, {id:string; iter:AsyncGenerator<VideoSample|null,void,unknown>}>();
    releaseIterators = async () => {
      await cur?.iter.return(undefined);
      await outCur?.iter.return(undefined);
      await Promise.all([...ovCur.values()].map(o => o.iter.return(undefined)));
      ovCur.clear();
    };
    const overlayFrame = async (i: number, track: 2|3) => {
      const x = ovFrames.find(f => (f.o.track ?? 2) === track && i >= f.first && i <= f.last);
      let c = ovCur.get(track);
      if (!x) { if(c) await c.iter.return(undefined); ovCur.delete(track); return null; }
      if (!c || c.id !== x.o.id) {
        await c?.iter.return(undefined);
        const stamps = (function* () {
          for (let f = i; f <= x.last; f++) yield Math.min(x.o.outS - 1e-3, x.o.inS + Math.max(0, f / fps - x.o.startAtS));
        })();
        c = { id: x.o.id, iter: new VideoSampleSink(vTracks[x.o.mediaId]!).samplesAtTimestamps(stamps) };
        ovCur.set(track,c);
      }
      const r = await c.iter.next();
      return r.done || !r.value ? null : {o:x.o,sample:r.value};
    };

    for (let i = 0; i < frames; i++) {
      if (opts.signal?.aborted) throw new SplitRenderError("canceled", "Exportação cancelada.");
      const idx = frameClip(i);
      const c = cfg.clips[idx]!;
      if (!cur || cur.index !== idx) {
        await cur?.iter.return(undefined);
        const first = i;
        let last = i;
        while (last + 1 < frames && frameClip(last + 1) === idx) last++;
        const stamps = (function* () {
          for (let f = first; f <= last; f++) {
            const local = f / fps - starts[idx]!;
            yield sourceAt(c, local);
          }
        })();
        cur = { index: idx, iter: new VideoSampleSink(vTracks[c.mediaId]!).samplesAtTimestamps(stamps) };
      }
      ctx.fillStyle = "#000";
      ctx.fillRect(0, 0, W, H);
      const r = await cur.iter.next();
      const sample = r.done ? null : r.value;
      const ov = await overlayFrame(i, 2);
      const ov3 = await overlayFrame(i, 3);
      const ovSrc = ov ? info[ov.o.mediaId]! : null;
      const lay = frameLayout(ov?.o ?? null, W, H, ovSrc ? ovSrc.width / ovSrc.height : 1);
      if (sample) {
        const src = info[c.mediaId]!;
        const m = lay.main;
        paintTransformed(ctx, src, m, transformAt(c, sourceAt(c, i / fps - starts[idx]!)), (crop, d) => sample.draw(ctx, crop.x, crop.y, crop.w, crop.h, d.x, d.y, d.w, d.h));
        sample.close();
      }
      // a sobreposição entra DEPOIS da cor do clipe principal (não recebe o filtro dele) e antes de marca/textos/legenda
      const drawOverlay = () => {
        let drawn = false;
        for (const layer of [ov, ov3]) {
          if (!layer) continue;
          const src = info[layer.o.mediaId]!;
          const R = frameLayout(layer.o,W,H,src.width/src.height).overlay;
          if (!R) continue;
          paintTransformed(ctx,src,R,{...layer.o,rotation:layer.o.rotation??0,opacity:layer.o.opacity??1},(crop,d)=>layer.sample.draw(ctx,crop.x,crop.y,crop.w,crop.h,d.x,d.y,d.w,d.h));
          drawn=true;
        }
        return drawn;
      };
      const lut = sample ? lutFor(c) : null;
      // textos (M3): depois da cor, mesma função da prévia; só nos quadros com texto ativo. Sem filtro de cor,
      // o texto entra antes da leitura dos pixels (uma leitura por quadro); com filtro, cor → texto → nova leitura.
      const trans = transitionAt(cfg.clips, idx, i / fps - starts[idx]!, clipDuration);
      const itr = usesImageTr ? imageTransitionAt(cfg.clips, idx, i / fps - starts[idx]!, clipDuration) : null;
      if (itr && held) {
        const prev = cfg.clips[idx - 1]!;
        if (!outCur || outCur.index !== idx) {
          await outCur?.iter.return(undefined);
          const first = i;
          const stamps = (function* () {
            for (let f = first; f < frames && frameClip(f) === idx && imageTransitionAt(cfg.clips, idx, f / fps - starts[idx]!, clipDuration); f++)
              yield outgoingSourceS(cfg.clips, idx, f / fps - starts[idx]!, clipDuration, fps)!;
          })();
          outCur = { index: idx, iter: new VideoSampleSink(vTracks[prev.mediaId]!).samplesAtTimestamps(stamps) };
        }
        const ro = await outCur.iter.next();
        const os = ro.done ? null : ro.value;
        const hctx = held.getContext("2d", { willReadFrequently: true })!;
        hctx.fillStyle = "#000";
        hctx.fillRect(0, 0, W, H);
        if (os) {
          const srcT = outgoingSourceS(cfg.clips, idx, i / fps - starts[idx]!, clipDuration, fps)!;
          paintTransformed(hctx, info[prev.mediaId]!, lay.main, transformAt(prev, srcT), (crop, d) => os.draw(hctx, crop.x, crop.y, crop.w, crop.h, d.x, d.y, d.w, d.h));
          os.close();
          const plut = lutFor(prev);
          if (plut) {
            const himg = hctx.getImageData(0, 0, W, H);
            applyColorLut(himg.data, W, plut, 0, W, { frame: i });
            hctx.putImageData(himg, 0, 0);
          }
        }
      }
      const hasText =
        Boolean(itr) ||
        Boolean(trans) || Boolean(ov) || Boolean(ov3) ||
        wmOn || Boolean(cfg.texts?.length && textsAt(cfg.texts, i / fps).length) || Boolean(capStyle && capCues.length && captionAt(capCues, i / fps, capStyle));
      // marca d'água, textos e, por cima, a legenda (M5)
      const overlays = () => {
        if (itr && inc) {
          inc.getContext("2d")!.drawImage(canvas, 0, 0);
          drawTransition(ctx, inc, held, itr.kind, itr.p, W, H);
        }
        paintTransition(ctx, trans, W, H);
        const o = drawOverlay();
        const w = (wmOn ? drawWatermark(ctx, cfg.watermark, opts.watermark, W, H, i / fps) : false) || o;
        const a = drawTexts(ctx, cfg.texts, i / fps, W, H) > 0 || w;
        const b = capStyle ? drawCaptions(ctx, capCues, capStyle, i / fps, W, H) : false;
        return a || b || Boolean(trans) || Boolean(itr);
      };
      let withText = false;
      if (hasText && !lut) withText = overlays();
      let img = await readFrame();
      let rgba = img.data;
      if (lut) {
        applyColorLut(rgba, W, lut, 0, W, { frame: i });
        if (hasText) {
          ctx.putImageData(img, 0, 0);
          withText = overlays();
          if (withText) {
            img = await readFrame();
            rgba = img.data;
          }
        }
      }
      if (i === thumbAt) {
        if (lut && !withText) ctx.putImageData(img, 0, 0); // a miniatura mostra a mesma cor (e os textos) do vídeo
        thumbnail = await new Promise<Blob | null>((res) => canvas.toBlob((b) => res(b), "image/jpeg", 0.85));
      }
      const frame = new VideoSample(rgbaToI420Limited(rgba, W, H, yuv), {
        format: "I420",
        codedWidth: W,
        codedHeight: H,
        timestamp: i / fps,
        duration: 1 / fps,
        colorSpace: BT709_LIMITED,
      });
      await video.add(frame, i % (fps * 2) === 0 ? { keyFrame: true } : undefined);
      frame.close();
      ov?.sample.close();
      ov3?.sample.close();
      await pushAudio(Math.min(totalAudio, Math.round(((i + 1) / fps + 1) * RATE)));
      opts.onProgress?.((i + 1) / frames);
    }
    await cur?.iter.return(undefined);
    await outCur?.iter.return(undefined);
    await Promise.all([...ovCur.values()].map(o=>o.iter.return(undefined)));
    ovCur.clear();
    await pushAudio(totalAudio);
    video.close();
    audio?.close();
    await output.finalize();
    const outBlob = sink.toBlob();
    sink.release();
    if (outBlob.size === 0) throw new SplitRenderError("empty_output", "O vídeo gerado ficou vazio.");
    return { blob: outBlob, thumbnail, durationS: frames / fps, hasAudio: withAudio, width: W, height: H };
  } catch (e) {
    if (e instanceof SplitRenderError) throw e;
    if (opts.signal?.aborted) throw new SplitRenderError("canceled", "Exportação cancelada.");
    throw new SplitRenderError("encode_failed", `Falha ao gerar o vídeo: ${e instanceof Error ? e.message : String(e)}`);
  } finally {
    opts.signal?.removeEventListener("abort", abort);
    await releaseIterators().catch(() => undefined);
  }
}

/** Duração de cada clipe, para a barra de progresso e a interface. */
export const studioClipDurations = (cfg: StudioConfig) => cfg.clips.map(clipDuration);

/** Resoluções que o codificador deste aparelho aceita no formato (consulta real ao WebCodecs). */
export async function supportedStudioResolutions(format: StudioConfig["format"]): Promise<(1920 | 1280)[]> {
  if (typeof VideoEncoder === "undefined") return [];
  const out: (1920 | 1280)[] = [];
  for (const r of [1920, 1280] as const) {
    const { width, height } = studioOutputSize(format, r);
    try {
      if (await canEncodeVideo("avc", { width, height })) out.push(r);
    } catch {
      /* aparelho sem suporte */
    }
  }
  return out;
}
