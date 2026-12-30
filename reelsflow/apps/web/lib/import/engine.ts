import "server-only";
import { listNames, s3Objects } from "@/lib/storage/object-store";
import { S3_REF, s3Append, s3Finish, s3ImportObjects, s3Offset } from "@/lib/storage/import-sink";
import { createHash } from "node:crypto";
import type { IncomingMessage } from "node:http";
import { createSHA256, type IHasher } from "hash-wasm";
import { MP4_SCAN_START, TUS_CHUNK, importFileName, nextRange, scanMp4, sniffVideoMime, type Mp4ScanState } from "@reelsflow/domain";
import { ImportError, safeGet } from "./safe-fetch";
import { IMPORT_MAX_DURATION_S } from "./run-import";

/**
 * Long Video Engine — importação em PARTES, retomável, sem o arquivo inteiro na memória e sem depender de uma
 * única execução de função:
 *  - a origem é lida por faixas (HTTP Range) e enviada ao Storage em partes de 6 MB pelo protocolo TUS (retomável);
 *  - cada execução trabalha no máximo `budgetMs` e salva o estado (offset confirmado no Storage, hash SHA-256
 *    serializado, leitura incremental do MP4, validador da origem); a próxima continua do último byte confirmado;
 *  - um lease no banco garante UMA execução por vez (a cadeia e retomadas do navegador não se atropelam);
 *  - SSRF: toda faixa passa por safeGet (DNS validado, IP fixo, redirecionamentos revalidados), com a sessão do
 *    usuário (sem service_role); a mídia nasce por begin_media_upload (papel, limite do plano, workspace).
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Sb = any;
type Open = (url: string, opts: { headers: Record<string, string>; signal: AbortSignal }) => Promise<{ res: IncomingMessage; url: URL }>;

export type EngineState = {
  v: 1;
  tus: string; // URL do envio TUS
  media: string;
  path: string;
  size: number;
  mime: string;
  name: string;
  validator: string | null; // ETag ou Last-Modified da origem (If-Range)
  offset: number; // bytes confirmados no Storage
  hash: string; // estado do SHA-256 (hash-wasm save), base64
  scan: Mp4ScanState;
  retries: number;
};

export type EngineDeps = {
  sb: Sb;
  tus: { endpoint: string; token: string; apikey: string };
  maxBytes: number;
  budgetMs: number;
  sliceBytes: number;
  open?: Open;
  fetchImpl?: typeof fetch;
  thumbWaitMs?: number;
  /** para testes de recuperação: interrompe a execução depois de N bytes confirmados */
  crashAfterBytes?: number;
};

export type StepResult = "more" | "done" | "failed" | "cancelled" | "busy" | "legacy";

const MAX_RETRIES = 5;
const b64 = (u: Uint8Array) => Buffer.from(u).toString("base64");
const b64d = (s: string) => new Uint8Array(Buffer.from(s, "base64"));
const tusMeta = (o: Record<string, string>) => Object.entries(o).map(([k, v]) => `${k} ${Buffer.from(v).toString("base64")}`).join(",");

class Stop extends Error {
  constructor(readonly result: StepResult) {
    super(result);
  }
}

export async function runImportStep(deps: EngineDeps, importId: string): Promise<StepResult> {
  const { sb } = deps;
  const f = deps.fetchImpl ?? fetch;
  const open: Open = deps.open ?? ((u, o) => safeGet(u, { headers: o.headers, signal: o.signal, timeoutMs: 20_000 }));
  const tusHeaders = { authorization: `Bearer ${deps.tus.token}`, apikey: deps.tus.apikey, "tus-resumable": "1.0.0" };

  const { data: claimed, error: cErr } = await sb.rpc("claim_media_import", { p_id: importId, p_seconds: Math.ceil(deps.budgetMs / 1000) + 60 });
  const job = (Array.isArray(claimed) ? claimed[0] : claimed) as { token: string; url: string; source: string; workspace_id: string; engine: EngineState | null } | undefined;
  if (cErr) throw new ImportError("claim_failed");
  if (!job?.token) return "busy";
  const token = job.token;
  const started = Date.now();
  const ac = new AbortController();
  let e: EngineState | null = job.engine ?? null;
  let hasher: IHasher | null = null;

  const save = async (release: boolean) => {
    const { data, error } = await sb.rpc("save_media_import", {
      p_id: importId, p_token: token, p_engine: e, p_bytes_done: e?.offset ?? 0, p_bytes_total: e?.size ?? null,
      p_release: release, p_seconds: Math.ceil(deps.budgetMs / 1000) + 60,
    });
    if (error) throw new ImportError("report_failed");
    if (data === "cancelled") throw new Stop("cancelled");
    if (data === "lost" || data === "failed" || data === "done") throw new Stop("busy");
  };
  const report = (status: string, extra: Record<string, unknown> = {}) => sb.rpc("report_media_import", { p_id: importId, p_status: status, ...extra });
  const notPublic = job.source === "gdrive" || job.source === "dropbox";

  /** Abre uma faixa da origem e valida o que voltou. */
  const openRange = async (start: number, end: number) => {
    const headers: Record<string, string> = { range: `bytes=${start}-${end}` };
    if (e?.validator) headers["if-range"] = e.validator;
    const { res, url } = await open(job.url, { headers, signal: ac.signal });
    const code = res.statusCode ?? 0;
    if (code === 401 || code === 403 || code === 404 || code === 410) {
      res.resume();
      throw new ImportError(notPublic ? "not_public" : "not_accessible");
    }
    if (String(res.headers["content-type"] ?? "").toLowerCase().startsWith("text/html")) {
      res.resume();
      throw new ImportError(notPublic ? "not_public" : "not_video");
    }
    const total = Number(String(res.headers["content-range"] ?? "").match(/\/(\d+)$/)?.[1]);
    if (code !== 206 || !Number.isFinite(total)) {
      res.resume();
      // primeira faixa sem suporte a Range → caminho antigo (arquivo pequeno de uma vez); depois disso → origem mudou
      throw e ? new ImportError("source_changed") : new Stop("legacy");
    }
    if (e && total !== e.size) {
      res.resume();
      throw new ImportError("source_changed");
    }
    return { res, url, total };
  };

  try {
    if (!e) {
      // ------------------------------------------------ primeira execução: tamanho, tipo, mídia e envio TUS
      // só os 16 primeiros bytes: tamanho total (Content-Range), tipo real e cabeçalhos; o resto entra no laço
      const first = await openRange(0, 15);
      if (first.total > deps.maxBytes) {
        first.res.destroy();
        throw new ImportError("too_large");
      }
      const head = await readSome(first.res, 16);
      const mime = sniffVideoMime(head);
      if (!mime) throw new ImportError("not_video");
      const name = importFileName(first.res.headers["content-disposition"] ?? null, first.url.toString(), `Importado de ${new URL(job.url).hostname}`);
      const ext = mime === "video/quicktime" ? "mov" : "mp4";
      const placeholder = createHash("sha256").update(`pending:${importId}`).digest("hex"); // trocado pelo hash real no fim
      const { data: begun, error: bErr } = await sb.rpc("begin_media_upload", {
        p_workspace: job.workspace_id,
        p_files: [{ name: `${name}.${ext}`, mime, size: first.total, sha256: placeholder }],
      });
      if (bErr || !begun?.[0]) throw new ImportError(/size/.test(bErr?.message ?? "") ? "too_large" : /plan limit: (storage_bytes|infra_storage_\w+|videos)/.test(bErr?.message ?? "") ? "storage_full" : "save_failed");
      const s3 = await s3ImportObjects(sb, begun[0].storage_path);
      let ref: string | null = null;
      if (s3) {
        ref = S3_REF + (await s3.createMultipart(begun[0].storage_path, mime).catch(() => ""));
        if (ref === S3_REF) {
          await sb.rpc("cancel_media_upload", { p_media: begun[0].media_id }).then(() => undefined, () => undefined);
          throw new ImportError("save_failed");
        }
      }
      const created = s3 ? null : await f(deps.tus.endpoint, {
        method: "POST",
        headers: {
          ...tusHeaders,
          "upload-length": String(first.total),
          "upload-metadata": tusMeta({ bucketName: "media", objectName: begun[0].storage_path, contentType: mime, cacheControl: "3600" }),
          "x-upsert": "false",
        },
      });
      const loc = created ? created.headers.get("location") : ref;
      if ((created && created.status !== 201) || !loc) {
        await sb.rpc("cancel_media_upload", { p_media: begun[0].media_id }).then(() => undefined, () => undefined);
        throw new ImportError("save_failed");
      }
      hasher = await createSHA256();
      hasher.init();
      e = {
        v: 1, tus: loc.startsWith(S3_REF) ? loc : new URL(loc, deps.tus.endpoint).toString(), media: begun[0].media_id, path: begun[0].storage_path, size: first.total,
        mime, name, validator: (first.res.headers.etag as string | undefined) ?? (first.res.headers["last-modified"] as string | undefined) ?? null,
        offset: 0, hash: b64(hasher.save()), scan: MP4_SCAN_START, retries: 0,
      };
      await save(false);
      await report("downloading", { p_bytes_total: e.size, p_name: name, p_media: null });
    } else {
      // ------------------------------------------------ retomada: confere o offset real no Storage
      hasher = await createSHA256();
      hasher.load(b64d(e.hash));
      let real: number;
      if (e.tus.startsWith(S3_REF)) {
        const objects = s3Objects();
        const off = objects ? await s3Offset(objects, e.path, e.tus.slice(S3_REF.length), TUS_CHUNK) : null;
        if (off === null) throw new ImportError("interrupted");
        real = off;
      } else {
        const h = await f(e.tus, { method: "HEAD", headers: tusHeaders });
        real = Number(h.headers.get("upload-offset"));
        if (h.status === 404 || h.status === 410 || !Number.isFinite(real)) throw new ImportError("interrupted");
      }
      if (real < e.offset) throw new ImportError("interrupted");
      if (real > e.offset) {
        // parte enviada mas não registrada (queda entre o envio e o salvamento): só recalcula hash e leitura do MP4
        const gap = await openRange(e.offset, real - 1);
        for await (const c of gap.res as AsyncIterable<Buffer>) {
          hasher.update(c);
          e.scan = scanMp4(e.scan, c, e.offset);
          e.offset += c.length;
        }
        if (e.offset !== real) throw new ImportError("source_changed");
        e.hash = b64(hasher.save());
        await save(false);
      }
    }

    // ------------------------------------------------ laço principal: faixa → partes de 6 MB → TUS
    const part = Buffer.allocUnsafe(TUS_CHUNK);
    while (e.offset < e.size) {
      if (Date.now() - started > deps.budgetMs) break;
      const range = nextRange(e.offset, e.size, deps.sliceBytes)!;
      const { res } = await openRange(range.start, range.end);
      res.setTimeout(30_000, () => res.destroy(new ImportError("timeout")));
      let fill = 0;
      const flush = async () => {
        const body = part.subarray(0, fill);
        if (e!.tus.startsWith(S3_REF)) {
          const objects = s3Objects();
          const ok = objects ? await s3Append(objects, e!.path, e!.tus.slice(S3_REF.length), e!.offset, body, TUS_CHUNK).catch(() => false) : false;
          if (!ok) throw new ImportError("save_failed");
        } else {
          const r = await f(e!.tus, {
            method: "PATCH",
            headers: { ...tusHeaders, "upload-offset": String(e!.offset), "content-type": "application/offset+octet-stream" },
            body,
          });
          if (r.status !== 204 || Number(r.headers.get("upload-offset")) !== e!.offset + fill) throw new ImportError("save_failed");
        }
        hasher!.update(body);
        e!.scan = scanMp4(e!.scan, body, e!.offset);
        e!.offset += fill;
        fill = 0;
        e!.hash = b64(hasher!.save());
        e!.retries = 0;
        if (e!.scan.bad) throw new ImportError("invalid_video");
        if (e!.scan.durationS !== null && e!.scan.durationS > IMPORT_MAX_DURATION_S) throw new ImportError("too_long");
        // queda simulada (testes): parte já no Storage, estado NÃO salvo, lease preso — como uma função encerrada à força
        if (deps.crashAfterBytes !== undefined && e!.offset >= deps.crashAfterBytes) throw new Stop("crash" as StepResult);
        await save(false);
      };
      let timeUp = false;
      for await (const c of res as AsyncIterable<Buffer>) {
        let p = 0;
        while (p < c.length) {
          const n = Math.min(c.length - p, TUS_CHUNK - fill);
          c.copy(part, fill, p, p + n);
          fill += n;
          p += n;
          if (fill === TUS_CHUNK || e.offset + fill === e.size) await flush();
        }
        if (Date.now() - started > deps.budgetMs) {
          timeUp = true;
          break; // a parte incompleta (< 6 MB) é baixada de novo na próxima execução
        }
      }
      res.destroy();
      if (timeUp) break;
    }

    if (e.offset < e.size) {
      await save(true); // libera o lease: a próxima execução continua daqui
      return "more";
    }

    // ------------------------------------------------ fim: validação, duplicado por conteúdo, conclusão
    const duration = e.scan.durationS;
    if (e.scan.bad || duration === null || duration <= 0) throw new ImportError("invalid_video");
    if (duration > IMPORT_MAX_DURATION_S) throw new ImportError("too_long");
    const sha = hasher.digest("hex");
    if (e.tus.startsWith(S3_REF)) {
      const objects = s3Objects();
      if (!objects || !(await s3Finish(objects, e.path, e.tus.slice(S3_REF.length), e.size).catch(() => false))) throw new ImportError("save_failed");
    }
    const { data: dup, error: hErr } = await sb.rpc("finish_media_import_hash", { p_id: importId, p_token: token, p_media: e.media, p_sha: sha });
    if (hErr) throw new ImportError("save_failed");
    if (dup) {
      await sb.rpc("cancel_media_upload", { p_media: e.media }).then(() => undefined, () => undefined);
      await report("done", { p_media: dup, p_duplicate: true, p_bytes_done: e.size, p_bytes_total: e.size, p_name: e.name, p_duration_s: Math.round(duration * 10) / 10 });
      return "done";
    }
    const st = await report("saving", { p_bytes_done: e.size, p_bytes_total: e.size, p_name: e.name, p_duration_s: Math.round(duration * 10) / 10, p_media: e.media });
    if (st.data === "cancelled") throw new Stop("cancelled");
    const until = Date.now() + (deps.thumbWaitMs ?? 15_000);
    while (Date.now() < until) {
      if ((await listNames(sb, `${job.workspace_id}/${e.media}`)).includes("thumb.jpg")) break;
      await new Promise((r) => setTimeout(r, 1000));
    }
    const { data: cs, error: ccErr } = await sb.rpc("complete_media_upload", { p_media: e.media });
    if (ccErr || cs === "failed") throw new ImportError("save_failed");
    await report("done", { p_media: e.media });
    return "done";
  } catch (err) {
    ac.abort();
    if (err instanceof Stop) {
      if ((err.result as string) === "crash") return "more";
      if (err.result === "legacy") await save(true).catch(() => undefined);
      return err.result;
    }
    const code = err instanceof ImportError ? err.code : "failed";
    // queda de rede numa origem retomável: não é fatal — salva e tenta de novo na próxima execução
    if (e && ["timeout", "connection_failed", "save_failed"].includes(code) && e.retries < MAX_RETRIES && e.offset < e.size) {
      e.retries += 1;
      await save(true).catch(() => undefined);
      return "more";
    }
    if (e?.media) await sb.rpc("cancel_media_upload", { p_media: e.media }).then(() => undefined, () => undefined);
    if (e?.tus) await f(e.tus, { method: "DELETE", headers: tusHeaders }).catch(() => undefined);
    await report("failed", { p_error: code }).catch(() => undefined);
    return "failed";
  }
}

async function readSome(res: IncomingMessage, n: number): Promise<Uint8Array> {
  const parts: Buffer[] = [];
  let got = 0;
  try {
    for await (const c of res as AsyncIterable<Buffer>) {
      parts.push(c);
      got += c.length;
      if (got >= n) break;
    }
  } finally {
    res.destroy();
  }
  return Buffer.concat(parts).subarray(0, n);
}
