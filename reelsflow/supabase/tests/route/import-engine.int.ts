// Long Video Engine (RC4) — integração LOCAL do motor de importação em partes:
// motor real (lib/import/engine) + funções SQL reais (migrations 48/49, Postgres local) + origem HTTP simulada com
// Range/ETag/If-Range servindo um MP4 SINTÉTICO gerado sob demanda (nada em disco, nada em memória inteira) + servidor
// TUS simulado (POST/HEAD/PATCH/DELETE) que confere offsets e calcula o SHA-256 do que recebeu.
// Mede memória (RSS do processo inteiro, incluindo os servidores simulados) e duração para 100 MB / 500 MB / 1 GB.
// Tamanhos grandes só com ENGINE_BIG=1 (padrão: 100 MB) para a suíte normal continuar rápida.
import { createHash } from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createUser, createWorkspaceAs, pool, uniqueEmail } from "../src/helpers";
import { runImportStep, type EngineDeps, type StepResult } from "@/lib/import/engine";

const MB = 1024 * 1024;
let currentUser: string | null = null;

// ---------------------------------------------------------------- Supabase simulado (RPCs reais no Postgres)
const SETOF = new Set(["claim_media_import", "begin_media_upload", "begin_media_import"]);
async function rpc(name: string, args: Record<string, unknown>) {
  const keys = Object.keys(args);
  const vals = keys.map((k) => (args[k] !== null && typeof args[k] === "object" ? JSON.stringify(args[k]) : args[k]));
  const call = `public.${name}(${keys.map((k, i) => `${k} => $${i + 1}`).join(", ")})`;
  const c = await pool.connect();
  try {
    await c.query("begin");
    await c.query("select set_config('request.jwt.claim.sub', $1, true)", [currentUser]);
    await c.query("set local role authenticated");
    const rows = (await c.query(SETOF.has(name) ? `select * from ${call}` : `select ${call} as r`, vals)).rows;
    await c.query("commit");
    return { data: SETOF.has(name) ? rows : rows[0].r, error: null };
  } catch (e) {
    await c.query("rollback");
    return { data: null, error: { message: (e as Error).message, code: (e as { code?: string }).code } };
  } finally {
    c.release();
  }
}
const sb = { rpc, storage: { from: () => ({ list: async () => ({ data: [{ name: "thumb.jpg" }], error: null }) }) } };

// ---------------------------------------------------------------- MP4 sintético determinístico
// ftyp (24) + mdat (resto) + moov no FIM (mvhd v0 com duração) — o caso difícil: duração só aparece no último byte.
const MOOV = (() => {
  const mvhd = Buffer.alloc(108);
  mvhd.writeUInt32BE(108, 0); mvhd.write("mvhd", 4);
  mvhd.writeUInt32BE(1000, 20); // timescale
  mvhd.writeUInt32BE(600_000, 24); // 600 s
  const moov = Buffer.alloc(8 + mvhd.length);
  moov.writeUInt32BE(moov.length, 0); moov.write("moov", 4); mvhd.copy(moov, 8);
  return moov;
})();
const FTYP = (() => { const b = Buffer.alloc(24); b.writeUInt32BE(24, 0); b.write("ftypisom", 4); b.writeUInt32BE(512, 12); b.write("isomiso2", 16); return b; })();
type Src = { size: number; seed: number; etag: string; noRange?: boolean; garbage?: boolean };
function header(src: Src): Buffer {
  const h = Buffer.alloc(32);
  FTYP.copy(h, 0);
  h.writeUInt32BE(src.size - 24 - MOOV.length, 24);
  if (src.garbage) h.write("\u0001\u0002\u0003\u0004", 28, "latin1");
  else h.write("mdat", 28);
  return h;
}
/** Bytes [start, end] do arquivo, sem materializar o arquivo. */
function slice(src: Src, start: number, end: number): Buffer {
  const out = Buffer.allocUnsafe(end - start + 1);
  const h = header(src);
  const moovAt = src.size - MOOV.length;
  for (let i = start, o = 0; i <= end; i++, o++) {
    out[o] = i < 32 ? h[i]! : i >= moovAt ? MOOV[i - moovAt]! : (i * 2654435761 + src.seed) >>> 24;
  }
  return out;
}
async function expectedSha(src: Src): Promise<string> {
  const h = createHash("sha256");
  for (let p = 0; p < src.size; p += 8 * MB) h.update(slice(src, p, Math.min(src.size, p + 8 * MB) - 1));
  return h.digest("hex");
}

// ---------------------------------------------------------------- origem simulada (Range, ETag, If-Range)
const sources = new Map<string, Src>();
let sourceRequests = 0;
const origin = http.createServer((req, res) => {
  sourceRequests++;
  const src = sources.get(req.url!.slice(1));
  if (!src) return void res.writeHead(404).end();
  const m = /^bytes=(\d+)-(\d+)?$/.exec(String(req.headers.range ?? ""));
  const ifRange = req.headers["if-range"];
  const full = src.noRange || !m || (ifRange !== undefined && ifRange !== src.etag);
  const start = full ? 0 : Number(m![1]);
  const end = full ? src.size - 1 : Math.min(src.size - 1, m![2] ? Number(m![2]) : src.size - 1);
  res.writeHead(full ? 200 : 206, {
    "content-type": "video/mp4", etag: src.etag, "content-length": String(end - start + 1),
    ...(full ? {} : { "content-range": `bytes ${start}-${end}/${src.size}` }),
  });
  let p = start;
  const pump = () => {
    while (p <= end) {
      const e = Math.min(end, p + 256 * 1024 - 1);
      const ok = res.write(slice(src, p, e));
      p = e + 1;
      if (!ok) return void res.once("drain", pump);
    }
    res.end();
  };
  res.on("close", () => { p = end + 1; });
  pump();
});
const open: NonNullable<EngineDeps["open"]> = (url, o) =>
  new Promise((resolve, reject) => {
    const key = new URL(url).pathname.slice(1);
    const r = http.get({ host: "127.0.0.1", port: (origin.address() as AddressInfo).port, path: `/${key}`, headers: o.headers, signal: o.signal }, (res) =>
      resolve({ res, url: new URL(url) }));
    r.on("error", reject);
  });

// ---------------------------------------------------------------- TUS simulado
type Up = { len: number; off: number; path: string; hash: ReturnType<typeof createHash>; sha?: string; deleted?: boolean };
const uploads = new Map<string, Up>();
let onPatch: ((u: Up) => Promise<void>) | null = null;
const tus = http.createServer(async (req, res) => {
  const id = req.url!.split("/").pop()!;
  if (req.method === "POST") {
    const meta = Object.fromEntries(String(req.headers["upload-metadata"]).split(",").map((kv) => { const [k, v] = kv.split(" "); return [k, Buffer.from(v!, "base64").toString()]; }));
    const nid = crypto.randomUUID();
    uploads.set(nid, { len: Number(req.headers["upload-length"]), off: 0, path: meta.objectName!, hash: createHash("sha256") });
    return void res.writeHead(201, { location: `/upload/resumable/${nid}` }).end();
  }
  const u = uploads.get(id);
  if (!u || u.deleted) return void res.writeHead(404).end();
  if (req.method === "HEAD") return void res.writeHead(200, { "upload-offset": String(u.off), "upload-length": String(u.len) }).end();
  if (req.method === "DELETE") { u.deleted = true; return void res.writeHead(204).end(); }
  if (req.method === "PATCH") {
    if (Number(req.headers["upload-offset"]) !== u.off) { req.resume(); return void res.writeHead(409).end(); }
    for await (const c of req as AsyncIterable<Buffer>) { u.hash.update(c); u.off += c.length; }
    if (u.off === u.len) {
      u.sha = u.hash.digest("hex");
      await pool.query("insert into storage.objects (bucket_id, name, owner, metadata) values ('media', $1, $2, jsonb_build_object('size', $3::bigint))", [u.path, currentUser, u.len]);
    }
    if (onPatch) await onPatch(u);
    return void res.writeHead(204, { "upload-offset": String(u.off) }).end();
  }
  res.writeHead(405).end();
});

// ---------------------------------------------------------------- utilidades
let user: string;
let tusEndpoint: string;
async function workspace(maxBytes: number): Promise<string> {
  const ws = (await createWorkspaceAs(user, `Engine ${Math.random()}`)).id;
  await pool.query(
    `insert into public.subscriptions (workspace_id, limits) values ($1, jsonb_build_object('max_upload_bytes', $2::bigint))
     on conflict (workspace_id) do update set limits = public.subscriptions.limits || excluded.limits`, [ws, maxBytes]);
  const eff = (await pool.query("select app.max_upload_bytes($1) n", [ws])).rows[0].n;
  if (Number(eff) !== maxBytes) throw new Error(`limite do plano não aplicado no banco de teste: ${eff}`);
  return ws;
}
async function begin(ws: string, key: string): Promise<string> {
  const r = await rpc("begin_media_import", { p_workspace: ws, p_source: "direct", p_url: `https://origem.teste/${key}` });
  if (r.error) throw new Error(r.error.message);
  return (r.data as { id: string }[])[0]!.id;
}
const row = async (id: string) => (await pool.query("select status, error_code, bytes_done, bytes_total, media_asset_id, duplicate, lease_token, engine from public.media_imports where id = $1", [id])).rows[0];
function deps(over: Partial<EngineDeps> = {}): EngineDeps {
  return { sb, tus: { endpoint: tusEndpoint, token: "t", apikey: "k" }, maxBytes: 2 * 1024 * MB, budgetMs: 60_000, sliceBytes: 96 * MB, open, thumbWaitMs: 0, ...over };
}
async function drain(id: string, d: EngineDeps, maxSteps = 500): Promise<{ last: StepResult; steps: number }> {
  let last: StepResult = "more";
  let steps = 0;
  while (last === "more" && steps < maxSteps) { last = await runImportStep(d, id); steps++; }
  return { last, steps };
}

beforeAll(async () => {
  await new Promise<void>((r) => origin.listen(0, "127.0.0.1", r));
  await new Promise<void>((r) => tus.listen(0, "127.0.0.1", r));
  tusEndpoint = `http://127.0.0.1:${(tus.address() as AddressInfo).port}/storage/v1/upload/resumable`;
  user = await createUser({ email: uniqueEmail("engine") });
  currentUser = user;
});
afterAll(async () => {
  if (process.env.ENGINE_METRICS) (await import("node:fs")).writeFileSync(process.env.ENGINE_METRICS, JSON.stringify(metrics, null, 1));
  origin.close();
  tus.close();
  await pool.end();
});

const SIZES = process.env.ENGINE_BIG === "1" ? [100, 500, 1024] : [100];
const metrics: Record<string, unknown>[] = [];

describe("Long Video Engine · transferência em partes (local, arquivos sintéticos)", () => {
  for (const mb of SIZES) {
    it(`${mb} MB: em partes de 6 MB, várias execuções curtas, hash e tamanho conferidos, memória limitada`, async () => {
      const size = mb * MB;
      const src: Src = { size, seed: mb, etag: `"v${mb}"` };
      sources.set(`f${mb}`, src);
      const ws = await workspace(size + MB);
      const id = await begin(ws, `f${mb}`);
      global.gc?.();
      const base = process.memoryUsage().rss;
      let peak = base;
      const t = setInterval(() => { peak = Math.max(peak, process.memoryUsage().rss); }, 20);
      const t0 = Date.now();
      const { last, steps } = await drain(id, deps({ budgetMs: 250 })); // orçamento curto força a cadeia de execuções
      const ms = Date.now() - t0;
      clearInterval(t);
      const r = await row(id);
      expect(last).toBe("done");
      expect(steps).toBeGreaterThan(1);
      expect(r).toMatchObject({ status: "done", error_code: null, duplicate: false });
      expect(Number(r.bytes_done)).toBe(size);
      const up = [...uploads.values()].find((u) => u.len === size && u.sha)!;
      const media = (await pool.query("select sha256, size_bytes, status::text s from public.media_assets where id = $1", [r.media_asset_id])).rows[0];
      expect(media.s).toBe("uploaded");
      expect(Number(media.size_bytes)).toBe(size);
      expect(media.sha256).toBe(up.sha); // hash calculado em partes (estado serializado entre execuções) = hash do que chegou ao Storage
      expect(media.sha256).toBe(await expectedSha(src)); // = hash do arquivo de origem
      const m = { sizeMB: mb, steps, seconds: +(ms / 1000).toFixed(1), MBps: +(mb / (ms / 1000)).toFixed(1), rssBaseMB: +(base / MB).toFixed(0), rssPeakMB: +(peak / MB).toFixed(0), rssGrowthMB: +((peak - base) / MB).toFixed(0) };
      metrics.push(m);
      console.log("[engine-metrics]", JSON.stringify(m));
      // memória não cresce com o tamanho do arquivo: teto generoso (parte de 6 MB + buffers de rede + GC)
      expect(peak - base).toBeLessThan(160 * MB);
    }, 600_000);
  }

  it("queda no meio (parte enviada, estado não salvo, lease preso): retoma do offset real do Storage e conclui íntegro", async () => {
    const src: Src = { size: 40 * MB, seed: 7, etag: '"c1"' };
    sources.set("crash", src);
    const ws = await workspace(100 * MB);
    const id = await begin(ws, "crash");
    expect(await runImportStep(deps({ crashAfterBytes: 13 * MB }), id)).toBe("more");
    const mid = await row(id);
    expect(mid.lease_token).not.toBeNull(); // execução "morta" ainda segura o lease
    const saved = Number(mid.bytes_done);
    const up = [...uploads.values()].find((u) => u.len === src.size)!;
    expect(up.off).toBeGreaterThan(saved); // o Storage tem mais do que o banco registrou
    expect(await runImportStep(deps(), id)).toBe("busy"); // outra execução não atropela
    await pool.query("update public.media_imports set lease_until = now() - interval '1 second' where id = $1", [id]);
    const { last } = await drain(id, deps());
    expect(last).toBe("done");
    const r = await row(id);
    const media = (await pool.query("select sha256 from public.media_assets where id = $1", [r.media_asset_id])).rows[0];
    expect(media.sha256).toBe(await expectedSha(src));
    expect(up.sha).toBe(media.sha256);
  }, 120_000);

  it("interrompida sem continuação → 'paused' e retomada continua do último byte confirmado", async () => {
    const src: Src = { size: 30 * MB, seed: 8, etag: '"p1"' };
    sources.set("pause", src);
    const ws = await workspace(100 * MB);
    const id = await begin(ws, "pause");
    expect(await runImportStep(deps({ budgetMs: 150 }), id)).toBe("more");
    const before = Number((await row(id)).bytes_done);
    expect(before).toBeGreaterThan(0);
    await pool.query("update public.media_imports set updated_at = now() - interval '5 minutes' where id = $1", [id]);
    await rpc("begin_media_import", { p_workspace: ws, p_source: "direct", p_url: "https://origem.teste/pause" }); // dispara a expiração
    expect((await row(id)).status).toBe("paused");
    const requestsBefore = sourceRequests;
    const { last } = await drain(id, deps());
    expect(last).toBe("done");
    expect(sourceRequests - requestsBefore).toBeLessThanOrEqual(3); // não baixou do zero de novo em várias voltas
    const media = (await pool.query("select m.sha256 from public.media_assets m join public.media_imports i on i.media_asset_id = m.id where i.id = $1", [id])).rows[0];
    expect(media.sha256).toBe(await expectedSha(src));
  }, 120_000);

  it("cancelamento durante a transferência: execução para, envio descartado", async () => {
    const src: Src = { size: 60 * MB, seed: 9, etag: '"x1"' };
    sources.set("cancel", src);
    const ws = await workspace(100 * MB);
    const id = await begin(ws, "cancel");
    onPatch = async (u) => {
      if (u.len === src.size && u.off >= 12 * MB) { onPatch = null; await rpc("cancel_media_import", { p_id: id }); }
    };
    const last = await runImportStep(deps(), id);
    onPatch = null;
    expect(last).toBe("cancelled");
    const r = await row(id);
    expect(r.status).toBe("cancelled");
    const up = [...uploads.values()].find((u) => u.len === src.size)!;
    expect(up.off).toBeLessThan(src.size);
    const left = (await pool.query("select status::text s from public.media_assets where workspace_id = $1", [ws])).rows;
    expect(left.every((x) => x.s !== "uploading" && x.s !== "uploaded")).toBe(true);
    expect(await runImportStep(deps(), id)).toBe("busy"); // não reabre
  }, 60_000);

  it("origem alterada no meio (ETag diferente) → falha 'source_changed', sem misturar arquivos", async () => {
    const src: Src = { size: 31 * MB, seed: 10, etag: '"s1"' };
    sources.set("changed", src);
    const ws = await workspace(100 * MB);
    const id = await begin(ws, "changed");
    expect(await runImportStep(deps({ budgetMs: 150 }), id)).toBe("more");
    src.etag = '"s2"';
    src.seed = 11;
    const { last } = await drain(id, deps());
    expect(last).toBe("failed");
    expect(await row(id)).toMatchObject({ status: "failed", error_code: "source_changed" });
    const up = [...uploads.values()].find((u) => u.len === src.size)!;
    expect(up.deleted).toBe(true);
  }, 60_000);

  it("mesmo conteúdo por outro link → reaproveita a mídia existente (duplicado) e descarta o envio novo", async () => {
    const a: Src = { size: 20 * MB, seed: 12, etag: '"d1"' };
    sources.set("dupA", a);
    sources.set("dupB", { ...a, etag: '"d2"' });
    const ws = await workspace(100 * MB);
    const ia = await begin(ws, "dupA");
    expect((await drain(ia, deps())).last).toBe("done");
    const ib = await begin(ws, "dupB");
    expect((await drain(ib, deps())).last).toBe("done");
    const [ra, rb] = [await row(ia), await row(ib)];
    expect(rb).toMatchObject({ status: "done", duplicate: true, media_asset_id: ra.media_asset_id });
    const n = (await pool.query("select count(*)::int n from public.media_assets where workspace_id = $1 and status in ('uploaded','uploading')", [ws])).rows[0].n;
    expect(n).toBe(1);
  }, 60_000);

  it("acima do limite efetivo → 'too_large' antes de transferir; sem Range → caminho antigo ('legacy'); conteúdo inválido → 'invalid_video'", async () => {
    const ws = await workspace(100 * MB);
    sources.set("big", { size: 80 * MB, seed: 13, etag: '"b"' });
    const big = await begin(ws, "big");
    expect(await runImportStep(deps({ maxBytes: 50 * MB }), big)).toBe("failed");
    expect(await row(big)).toMatchObject({ status: "failed", error_code: "too_large", bytes_done: "0" });

    sources.set("norange", { size: 5 * MB, seed: 14, etag: '"n"', noRange: true });
    const nr = await begin(ws, "norange");
    expect(await runImportStep(deps(), nr)).toBe("legacy");
    expect((await row(nr)).lease_token).toBeNull();
    await rpc("cancel_media_import", { p_id: nr });

    sources.set("garbage", { size: 20 * MB, seed: 15, etag: '"g"', garbage: true });
    const g = await begin(ws, "garbage");
    expect((await drain(g, deps())).last).toBe("failed");
    expect(await row(g)).toMatchObject({ status: "failed", error_code: "invalid_video" });
  }, 60_000);
});
