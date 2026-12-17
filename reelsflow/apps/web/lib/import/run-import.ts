import "server-only";
import { createHash } from "node:crypto";
import { importFileName, mp4DurationS, sniffVideoMime } from "@reelsflow/domain";
import { ImportError, readHead, readLimited, safeGet, type Resolver } from "./safe-fetch";

/**
 * Executa uma importação já registrada (begin_media_import), com a SESSÃO DO USUÁRIO:
 * download protegido → valida MP4/MOV e duração → duplicado por conteúdo (sha256) → begin_media_upload →
 * Storage → espera curta pela miniatura (gerada pelo navegador, se a tela estiver aberta) → complete_media_upload,
 * que agenda o job 'probe' do worker. Mesmo caminho e mesmas regras de um envio pelo navegador.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Sb = any;

export const IMPORT_MAX_DURATION_S = 3 * 60 * 60;
const STORAGE_CAP = 50 * 1024 * 1024; // limite do bucket 'media' (migration 2)

export type ImportJob = { id: string; workspaceId: string; source: "direct" | "gdrive" | "dropbox"; url: string; host: string };

async function report(sb: Sb, id: string, status: string, extra: Record<string, unknown> = {}): Promise<string> {
  const { data, error } = await sb.rpc("report_media_import", { p_id: id, p_status: status, ...extra });
  if (error) throw new ImportError("report_failed");
  return data as string;
}

export async function runImport(
  sb: Sb,
  job: ImportJob,
  opts: { maxBytes: number; resolve?: Resolver; thumbWaitMs?: number; deadlineMs?: number } ,
): Promise<{ status: "done" | "failed" | "cancelled"; mediaId?: string; code?: string }> {
  const maxBytes = Math.min(opts.maxBytes, STORAGE_CAP);
  const ac = new AbortController();
  let mediaId: string | null = null;
  try {
    if ((await report(sb, job.id, "downloading", { p_bytes_done: 0 })) === "cancelled") return { status: "cancelled" };
    const { res, url } = await safeGet(job.url, { signal: ac.signal, resolve: opts.resolve });
    const code = res.statusCode ?? 0;
    if (code === 401 || code === 403 || code === 404 || code === 410) {
      res.resume();
      throw new ImportError(job.source === "gdrive" || job.source === "dropbox" ? "not_public" : "not_accessible");
    }
    if (code !== 200) {
      res.resume();
      throw new ImportError("not_accessible");
    }
    const ctype = String(res.headers["content-type"] ?? "").toLowerCase();
    if (ctype.startsWith("text/html")) {
      res.resume();
      throw new ImportError(job.source === "gdrive" || job.source === "dropbox" ? "not_public" : "not_video");
    }
    const total = Number(res.headers["content-length"]) || null;
    let last = 0;
    const buf = await readLimited(res, maxBytes, {
      deadline: Date.now() + (opts.deadlineMs ?? 200_000),
      onProgress: async (n) => {
        if (Date.now() - last < 1500) return;
        last = Date.now();
        if ((await report(sb, job.id, "downloading", { p_bytes_done: n, p_bytes_total: total })) === "cancelled") {
          ac.abort();
          throw new ImportError("cancelled");
        }
      },
    });
    const mime = sniffVideoMime(buf.subarray(0, 16));
    if (!mime) throw new ImportError("not_video");
    const duration = mp4DurationS(buf);
    if (duration === null || duration <= 0) throw new ImportError("invalid_video");
    if (duration > IMPORT_MAX_DURATION_S) throw new ImportError("too_long");
    const name = importFileName(res.headers["content-disposition"] ?? null, url.toString(), `Importado de ${job.host}`);
    const sha = createHash("sha256").update(buf).digest("hex");

    if ((await report(sb, job.id, "saving", { p_bytes_done: buf.length, p_bytes_total: buf.length, p_name: name, p_duration_s: Math.round(duration * 10) / 10 })) === "cancelled")
      return { status: "cancelled" };

    // mesmo conteúdo já na Biblioteca → reaproveita (não duplica arquivo nem consumo)
    const { data: dup } = await sb
      .from("media_assets").select("id").eq("workspace_id", job.workspaceId).eq("sha256", sha).is("deleted_at", null)
      .in("status", ["uploaded", "processing", "ready"]).limit(1).maybeSingle();
    if (dup?.id) {
      await report(sb, job.id, "done", { p_media: dup.id, p_duplicate: true });
      return { status: "done", mediaId: dup.id };
    }

    const ext = mime === "video/quicktime" ? "mov" : "mp4";
    const { data: begun, error: bErr } = await sb.rpc("begin_media_upload", {
      p_workspace: job.workspaceId,
      p_files: [{ name: `${name}.${ext}`, mime, size: buf.length, sha256: sha }],
    });
    if (bErr || !begun?.[0]) throw new ImportError(/size/.test(bErr?.message ?? "") ? "too_large" : /plan limit: (storage_bytes|infra_storage_\w+|videos)/.test(bErr?.message ?? "") ? "storage_full" : "save_failed");
    mediaId = begun[0].media_id as string;
    const path = begun[0].storage_path as string;
    const { error: upErr } = await sb.storage.from("media").upload(path, buf, { contentType: mime, upsert: false });
    if (upErr) throw new ImportError("save_failed");

    // a tela aberta gera a miniatura a partir do arquivo salvo; espera curta e segue sem ela se não vier
    if ((await report(sb, job.id, "saving", { p_media: mediaId })) === "cancelled") throw new ImportError("cancelled");
    const until = Date.now() + (opts.thumbWaitMs ?? 15_000);
    while (Date.now() < until) {
      const { data: files } = await sb.storage.from("media").list(`${job.workspaceId}/${mediaId}`);
      if ((files ?? []).some((f: { name: string }) => f.name === "thumb.jpg")) break;
      await new Promise((r) => setTimeout(r, 1000));
    }
    const { data: st, error: cErr } = await sb.rpc("complete_media_upload", { p_media: mediaId });
    if (cErr || st === "failed") throw new ImportError("save_failed");
    const fin = await report(sb, job.id, "done", { p_media: mediaId });
    return { status: fin === "cancelled" ? "cancelled" : "done", mediaId };
  } catch (e) {
    ac.abort();
    const codeOut = e instanceof ImportError ? e.code : "failed";
    // envio registrado mas não concluído: remove (o worker apaga o arquivo, se já gravado)
    if (mediaId) await sb.rpc("cancel_media_upload", { p_media: mediaId }).then(() => undefined, () => undefined);
    if (codeOut === "cancelled") return { status: "cancelled" };
    await report(sb, job.id, "failed", { p_error: codeOut }).catch(() => undefined);
    return { status: "failed", code: codeOut };
  }
}

// ---------------------------------------------------------------- YouTube (somente metadados oficiais)

export type YoutubeInfo = { title: string; author: string | null; thumbnail: string | null; durationS: number | null };

function isoDurationS(iso: string): number | null {
  const m = iso.match(/^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/);
  if (!m) return null;
  return Number(m[1] ?? 0) * 86400 + Number(m[2] ?? 0) * 3600 + Number(m[3] ?? 0) * 60 + Number(m[4] ?? 0);
}

/** oEmbed oficial (sem chave): título, canal, miniatura. Duração só com YOUTUBE_API_KEY (YouTube Data API v3). */
export async function youtubeInfo(videoId: string, canonical: string): Promise<YoutubeInfo | null> {
  const r = await fetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(canonical)}`, {
    signal: AbortSignal.timeout(8000),
    redirect: "error",
  }).catch(() => null);
  if (!r?.ok) return null;
  const j = (await r.json().catch(() => null)) as { title?: string; author_name?: string; thumbnail_url?: string } | null;
  if (!j?.title) return null;
  let durationS: number | null = null;
  const key = process.env.YOUTUBE_API_KEY;
  if (key) {
    const d = await fetch(`https://www.googleapis.com/youtube/v3/videos?part=contentDetails&id=${videoId}&key=${encodeURIComponent(key)}`, {
      signal: AbortSignal.timeout(8000),
      redirect: "error",
    }).catch(() => null);
    const dj = d?.ok ? ((await d.json().catch(() => null)) as { items?: Array<{ contentDetails?: { duration?: string } }> } | null) : null;
    const iso = dj?.items?.[0]?.contentDetails?.duration;
    if (iso) durationS = isoDurationS(iso);
  }
  const thumb = j.thumbnail_url && /^https:\/\/i\d?\.ytimg\.com\//.test(j.thumbnail_url) ? j.thumbnail_url : `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
  return { title: j.title.slice(0, 200), author: j.author_name?.slice(0, 120) ?? null, thumbnail: thumb, durationS };
}

// ---------------------------------------------------------------- inspeção leve (antes de importar)

export async function inspectRemote(url: string, resolve?: Resolver): Promise<{ ok: true; mime: string | null; size: number | null; name: string } | { ok: false; code: string }> {
  try {
    const { res, url: final } = await safeGet(url, { headers: { range: "bytes=0-65535" }, timeoutMs: 10_000, resolve });
    const code = res.statusCode ?? 0;
    const ctype = String(res.headers["content-type"] ?? "").toLowerCase();
    if (code !== 200 && code !== 206) {
      res.resume();
      return { ok: false, code: code === 401 || code === 403 || code === 404 ? "not_public" : "not_accessible" };
    }
    if (ctype.startsWith("text/html")) {
      res.resume();
      return { ok: false, code: "not_public" };
    }
    const head = await readHead(res, 64);
    const range = String(res.headers["content-range"] ?? "").match(/\/(\d+)$/);
    const size = range ? Number(range[1]) : code === 200 ? Number(res.headers["content-length"]) || null : null;
    return { ok: true, mime: sniffVideoMime(head.subarray(0, 16)), size, name: importFileName(res.headers["content-disposition"] ?? null, final.toString(), final.hostname) };
  } catch (e) {
    return { ok: false, code: e instanceof ImportError ? (e.code === "too_large" ? "not_accessible" : e.code) : "not_accessible" };
  }
}
