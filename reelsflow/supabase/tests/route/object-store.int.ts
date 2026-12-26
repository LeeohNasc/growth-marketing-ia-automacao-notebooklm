// Armazenamento do app (Cloudflare R2 preparado): padrão Supabase inalterado; S3 só com configuração completa;
// leitura por estado do workspace (mig 56); envio direto/multipart com autorização por caminho e tamanho assinado.
// As partes "S3 real" usam o servidor S3 local (S3_IT_*), o mesmo papel do R2; sem ele, são puladas.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const receipts: { path: string; size: number }[] = [];
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({ rpc: async (_fn: string, a: { p_path: string; p_size: number }) => (receipts.push({ path: a.p_path, size: a.p_size }), { error: null }) }),
}));
const { signReadUrls, storageConfig, readObjectBytes } = await import("@/lib/storage/object-store");
const { handleStorageUpload, PART_SIZE, __resetUploadRateLimit } = await import("@/lib/storage/upload-handler");
const { S3Objects } = await import("@reelsflow/s3");

const env = process.env;
const REAL = Boolean(env.S3_IT_ENDPOINT && env.S3_IT_KEY && env.S3_IT_SECRET);
const S3_ENV = REAL
  ? { NEXT_PUBLIC_STORAGE_DRIVER: "s3", S3_ENDPOINT: env.S3_IT_ENDPOINT, S3_ACCESS_KEY_ID: env.S3_IT_KEY, S3_SECRET_ACCESS_KEY: env.S3_IT_SECRET, S3_BUCKET: env.S3_IT_BUCKET || "s3it", S3_REGION: env.S3_IT_REGION || "auto" }
  : { NEXT_PUBLIC_STORAGE_DRIVER: "s3", S3_ENDPOINT: "https://conta.r2.cloudflarestorage.com", S3_ACCESS_KEY_ID: "AKIDEXEMPLO", S3_SECRET_ACCESS_KEY: "segredo-de-teste" };
const cfg = storageConfig(S3_ENV as NodeJS.ProcessEnv);
const uuid = () => crypto.randomUUID();
type Target = { workspace_id: string; backend: "supabase" | "s3"; kind: string; size_bytes: number | null; mime: string | null } | null;

type Rate = { data?: unknown; error?: { code: string } | null };
function fake(opts: { backends?: Record<string, string>; targets?: Record<string, Target>; missingInSupabase?: string[]; rate?: () => Rate } = {}) {
  const missing = new Set(opts.missingInSupabase ?? []);
  const createSignedUrls = vi.fn(async (paths: string[]) => ({ data: paths.map((p) => ({ path: p, signedUrl: `https://sb/${p}`, error: missing.has(p) ? "Object not found" : null })) }));
  const download = vi.fn(async (p: string) => (missing.has(p) ? { data: null, error: { message: "nf" } } : { data: new Blob([`sb:${p}`]), error: null }));
  return {
    createSignedUrls,
    client: {
      storage: { from: () => ({ createSignedUrls, download }) },
      from: () => ({ select: () => ({ in: async (_c: string, ids: string[]) => ({ data: ids.filter((i) => opts.backends?.[i]).map((id) => ({ id, storage_backend: opts.backends![id] })) }) }) }),
      rpc: async (fn: string, a: { p_path: string }) =>
        fn === "storage_rate_check" ? { data: null, error: null, ...(opts.rate?.() ?? { data: { allowed: true, retry_after: 0 } }) } : { data: opts.targets?.[a.p_path] ?? null, error: null },
    },
  };
}

beforeEach(() => {
  receipts.length = 0;
  __resetUploadRateLimit();
});
afterEach(() => vi.restoreAllMocks());

describe("configuração", () => {
  it("padrão é Supabase; S3 incompleto ou endpoint inválido continua Supabase", () => {
    expect(storageConfig({} as NodeJS.ProcessEnv)).toEqual({ driver: "supabase" });
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(storageConfig({ NEXT_PUBLIC_STORAGE_DRIVER: "s3", S3_ENDPOINT: "https://x" } as NodeJS.ProcessEnv)).toEqual({ driver: "supabase" });
    expect(storageConfig({ ...S3_ENV, S3_ENDPOINT: "ftp://x" } as NodeJS.ProcessEnv)).toEqual({ driver: "supabase" });
    expect(cfg.driver).toBe("s3");
  });
});

describe("leitura", () => {
  it("Supabase (padrão): assina pelo cliente do usuário, sem duplicar caminhos e sem consultar workspaces", async () => {
    const ws = uuid();
    const f = fake();
    const out = await signReadUrls(f.client, [`${ws}/a/original.mp4`, `${ws}/a/original.mp4`], 600, { driver: "supabase" });
    expect(f.createSignedUrls).toHaveBeenCalledWith([`${ws}/a/original.mp4`], 600);
    expect(out.size).toBe(1);
  });

  it("S3: estado do workspace decide; sem acesso não assina; '..' recusado; validade até 1 h; segredo fora da URL", async () => {
    const [wS3, wSb, wRev, wOther] = [uuid(), uuid(), uuid(), uuid()];
    const f = fake({ backends: { [wS3]: "s3", [wSb]: "supabase", [wRev]: "reverting" }, missingInSupabase: [`${wRev}/m/b.mp4`] });
    const paths = [`${wS3}/m/a.mp4`, `${wSb}/m/a.mp4`, `${wRev}/m/a.mp4`, `${wRev}/m/b.mp4`, `${wOther}/m/a.mp4`, `${wS3}/../${wOther}/x.mp4`, "sem-prefixo.mp4"];
    const out = await signReadUrls(f.client, paths, 86400, cfg, new Date("2026-12-26T12:00:00Z"));
    expect([...out.keys()].sort()).toEqual([`${wS3}/m/a.mp4`, `${wSb}/m/a.mp4`, `${wRev}/m/a.mp4`, `${wRev}/m/b.mp4`].sort());
    const u = new URL(out.get(`${wS3}/m/a.mp4`)!);
    expect(u.searchParams.get("X-Amz-Expires")).toBe("3600");
    expect(out.get(`${wS3}/m/a.mp4`)).not.toContain(S3_ENV.S3_SECRET_ACCESS_KEY);
    expect(out.get(`${wSb}/m/a.mp4`)).toBe(`https://sb/${wSb}/m/a.mp4`);
    expect(out.get(`${wRev}/m/a.mp4`)).toBe(`https://sb/${wRev}/m/a.mp4`); // reversão: Supabase primeiro
    expect(out.get(`${wRev}/m/b.mp4`)).toContain("X-Amz-Signature"); // ainda só no S3
  });

  it.skipIf(!REAL)("S3 real: em migração lê do S3 o que já foi copiado e do Supabase o resto; bytes para a transcrição", async () => {
    const ws = uuid();
    const objects = new S3Objects((cfg as { s3: never }).s3);
    await objects.putObject(`${ws}/m/copiado.mp4`, new TextEncoder().encode("no-s3"), "video/mp4");
    const f = fake({ backends: { [ws]: "migrating" } });
    const out = await signReadUrls(f.client, [`${ws}/m/copiado.mp4`, `${ws}/m/pendente.mp4`], 600, cfg);
    expect(out.get(`${ws}/m/copiado.mp4`)).toContain("X-Amz-Signature");
    expect(out.get(`${ws}/m/pendente.mp4`)).toBe(`https://sb/${ws}/m/pendente.mp4`);
    expect(Buffer.from((await readObjectBytes(f.client, `${ws}/m/copiado.mp4`, cfg))!).toString()).toBe("no-s3");
    expect(Buffer.from((await readObjectBytes(f.client, `${ws}/m/pendente.mp4`, cfg))!).toString()).toBe(`sb:${ws}/m/pendente.mp4`);
    expect(await readObjectBytes(fake().client, `${ws}/m/copiado.mp4`, cfg)).toBeNull(); // sem acesso ao workspace
    await objects.remove([`${ws}/m/copiado.mp4`]);
  });
});

describe("envio (rota /api/storage/upload)", () => {
  const user = uuid();
  it("desligado, sem sessão, sem autorização e workspace em Supabase", async () => {
    const ws = uuid();
    const p = `${ws}/m/original.mp4`;
    expect((await handleStorageUpload(fake().client, user, { action: "put", path: p }, { driver: "supabase" })).status).toBe(404);
    expect((await handleStorageUpload(fake().client, null, { action: "put", path: p }, cfg)).status).toBe(401);
    expect((await handleStorageUpload(fake().client, user, { action: "put", path: p, size: 10, mime: "video/mp4" }, cfg)).status).toBe(403);
    expect((await handleStorageUpload(fake().client, user, { action: "put", path: `../${p}` }, cfg)).status).toBe(400);
    const sb = fake({ targets: { [p]: { workspace_id: ws, backend: "supabase", kind: "original", size_bytes: 10, mime: "video/mp4" } } });
    expect((await handleStorageUpload(sb.client, user, { action: "mp_create", path: p }, cfg)).body).toEqual({ mode: "supabase" });
  });

  it("PUT direto: tamanho, tipo e original conferidos antes de assinar", async () => {
    const ws = uuid();
    const orig = `${ws}/m/original.mp4`, thumb = `${ws}/m/thumb.jpg`;
    const f = fake({ targets: { [orig]: { workspace_id: ws, backend: "s3", kind: "original", size_bytes: 1000, mime: "video/mp4" }, [thumb]: { workspace_id: ws, backend: "s3", kind: "thumbnail", size_bytes: null, mime: "image/jpeg" } } });
    const put = (b: object) => handleStorageUpload(f.client, user, { action: "put", ...b }, cfg);
    expect((await put({ path: orig, size: 999, mime: "video/mp4" })).body.error).toBe("size_mismatch");
    expect((await put({ path: orig, size: 51 * 1024 * 1024, mime: "video/mp4" })).status).toBe(413);
    expect((await put({ path: orig, size: 1000, mime: "text/html" })).status).toBe(415);
    expect((await put({ path: thumb, size: 100, mime: "image/png" })).status).toBe(415);
    const ok = await put({ path: thumb, size: 100, mime: "image/jpeg" });
    expect(ok.status).toBe(200);
    expect(new URL(String(ok.body.url)).searchParams.get("X-Amz-SignedHeaders")).toBe("content-length;content-type;host");
    expect(new URL(String(ok.body.url)).searchParams.get("X-Amz-Expires")).toBe("300");
  });

  it("limite global: o banco decide (429 com espera); banco fora do ar recusa; sem a mig 57 usa a reserva local", async () => {
    const put = (f: ReturnType<typeof fake>, u = "u-rate") => handleStorageUpload(f.client, u, { action: "put", path: `${uuid()}/x` }, cfg);
    const blocked = await put(fake({ rate: () => ({ data: { allowed: false, retry_after: 42 } }) }));
    expect(blocked).toEqual({ status: 429, body: { error: "rate_limited", retryAfter: 42 } });
    expect((await put(fake({ rate: () => ({ error: { code: "57014" } }) }))).status).toBe(503);
    const legacy = fake({ rate: () => ({ error: { code: "PGRST202" } }) });
    let last = 0;
    for (let i = 0; i < 120; i++) last = (await put(legacy)).status;
    expect(last).not.toBe(429); // 120 dentro do limite (403: caminho sem workspace no falso)
    expect((await put(legacy)).status).toBe(429);
  });

  it.skipIf(!REAL)("S3 real: PUT com tamanho diferente do assinado é recusado pelo provedor; o certo grava", async () => {
    const ws = uuid();
    const thumb = `${ws}/m/thumb.jpg`;
    const f = fake({ targets: { [thumb]: { workspace_id: ws, backend: "s3", kind: "thumbnail", size_bytes: null, mime: "image/jpeg" } } });
    const r = await handleStorageUpload(f.client, user, { action: "put", path: thumb, size: 10, mime: "image/jpeg" }, cfg);
    const url = String(r.body.url);
    const bad = await fetch(url, { method: "PUT", headers: { "content-type": "image/jpeg" }, body: Buffer.alloc(5000, 1) });
    expect(bad.ok).toBe(false);
    const good = await fetch(url, { method: "PUT", headers: { "content-type": "image/jpeg" }, body: Buffer.alloc(10, 1) });
    expect(good.ok).toBe(true);
    expect(await new S3Objects((cfg as { s3: never }).s3).size(thumb)).toBe(10);
  });

  it.skipIf(!REAL)("S3 real: multipart retomável de ponta a ponta, partes conferidas no provedor e recibo gravado", async () => {
    const ws = uuid();
    const p = `${ws}/m/original.mp4`;
    const total = PART_SIZE * 2 + 1234;
    const data = Buffer.alloc(total);
    for (let i = 0; i < total; i += 4096) data[i] = i % 251;
    const f = fake({ targets: { [p]: { workspace_id: ws, backend: "s3", kind: "original", size_bytes: total, mime: "video/mp4" } } });
    const call = (b: object) => handleStorageUpload(f.client, user, { path: p, ...b }, cfg);
    const c = await call({ action: "mp_create" });
    expect(c.body).toMatchObject({ mode: "s3", parts: 3, partSize: PART_SIZE });
    const uploadId = String(c.body.uploadId);
    expect((await call({ action: "mp_sign", uploadId, parts: [4] })).status).toBe(400);
    const urls = (await call({ action: "mp_sign", uploadId, parts: [1, 2, 3] })).body.urls as Record<string, string>;
    expect(new URL(urls[1]).searchParams.get("X-Amz-Expires")).toBe("900");
    // parte com tamanho errado: o provedor recusa (content-length assinado)
    expect((await fetch(urls[1]!, { method: "PUT", body: data.subarray(0, 100) })).ok).toBe(false);
    expect((await fetch(urls[1]!, { method: "PUT", body: data.subarray(0, PART_SIZE) })).ok).toBe(true);
    // "queda": concluir com partes faltando é recusado; a lista mostra o que já foi aceito (retomada)
    expect((await call({ action: "mp_complete", uploadId })).body.error).toBe("incomplete");
    expect((await call({ action: "mp_list", uploadId })).body.parts).toEqual([{ partNumber: 1, size: PART_SIZE }]);
    expect((await fetch(urls[2]!, { method: "PUT", body: data.subarray(PART_SIZE, 2 * PART_SIZE) })).ok).toBe(true);
    expect((await fetch(urls[3]!, { method: "PUT", body: data.subarray(2 * PART_SIZE) })).ok).toBe(true);
    const done = await call({ action: "mp_complete", uploadId });
    expect(done.body).toMatchObject({ ok: true, size: total });
    expect(receipts).toEqual([{ path: p, size: total }]);
    const back = await new S3Objects((cfg as { s3: never }).s3).getObject(p);
    expect(Buffer.from(back!).equals(data)).toBe(true);
    await new S3Objects((cfg as { s3: never }).s3).remove([p]);
  });
});

describe("envio pelo navegador (lib/storage/client-upload)", () => {
  it.skipIf(!REAL)("retoma depois de queda: partes já aceitas são puladas; falha de rede numa parte é repetida", async () => {
    const { multipartTarget, multipartUpload } = await import("@/lib/storage/client-upload");
    const user = "u-navegador";
    const ws = uuid();
    const p = `${ws}/m/original.mp4`;
    const total = PART_SIZE * 2 + 99;
    const data = Buffer.alloc(total, 7);
    const f = fake({ targets: { [p]: { workspace_id: ws, backend: "s3", kind: "original", size_bytes: total, mime: "video/mp4" } } });
    const mem = new Map<string, string>();
    const storage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k) };
    const putUrls: string[] = [];
    let failNext = 0;
    let killAfterFirst = true;
    const fetchImpl = (async (url: string, init?: RequestInit) => {
      if (url === "/api/storage/upload") {
        const r = await handleStorageUpload(f.client, user, JSON.parse(String(init!.body)), cfg);
        return new Response(JSON.stringify(r.body), { status: r.status });
      }
      putUrls.push(url);
      if (killAfterFirst && putUrls.length > 1) throw new Error("queda da conexão");
      if (failNext > 0) { failNext--; throw new Error("rede instável"); }
      return fetch(url, init);
    }) as typeof fetch;
    const sleep = async () => {};
    const t1 = await multipartTarget(p, { fetchImpl, storage });
    expect(t1).toMatchObject({ mode: "s3", resumed: false });
    await expect(multipartUpload(new Blob([data]), p, t1 as never, { fetchImpl, storage, sleep, retries: 0, concurrency: 1 })).rejects.toThrow();
    // reabre a página: mesmo uploadId, só as partes 2 e 3 são enviadas; uma falha de rede é repetida
    killAfterFirst = false;
    failNext = 1;
    const sent: number[] = [];
    const t2 = await multipartTarget(p, { fetchImpl, storage });
    expect(t2).toMatchObject({ mode: "s3", resumed: true, uploadId: (t1 as { uploadId: string }).uploadId });
    const before = putUrls.length;
    await multipartUpload(new Blob([data]), p, t2 as never, { fetchImpl, storage, sleep, concurrency: 1, onProgress: (s) => sent.push(s) });
    const parts = putUrls.slice(before).map((u) => new URL(u).searchParams.get("partNumber"));
    expect(new Set(parts)).toEqual(new Set(["2", "3"]));
    expect(sent[0]).toBe(PART_SIZE); // começa do que já estava no provedor
    expect(receipts.at(-1)).toEqual({ path: p, size: total });
    expect(mem.size).toBe(0);
    await new S3Objects((cfg as { s3: never }).s3).remove([p]);
  });
});
