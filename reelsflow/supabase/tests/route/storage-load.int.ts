// Carga do caminho S3 (local, servidor S3 do Supabase local no papel do R2). Mede e registra; limites folgados.
// Só roda com S3_IT_*. Resultado impresso como JSON ("CARGA ...") para a documentação.
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ rpc: async () => ({ error: null }) }) }));
const { signReadUrls, storageConfig } = await import("@/lib/storage/object-store");
const { handleStorageUpload, PART_SIZE, __resetUploadRateLimit } = await import("@/lib/storage/upload-handler");
const { S3Objects } = await import("@reelsflow/s3");

const env = process.env;
const REAL = Boolean(env.S3_IT_ENDPOINT && env.S3_IT_KEY && env.S3_IT_SECRET);
const cfg = storageConfig({ NEXT_PUBLIC_STORAGE_DRIVER: "s3", S3_ENDPOINT: env.S3_IT_ENDPOINT, S3_ACCESS_KEY_ID: env.S3_IT_KEY, S3_SECRET_ACCESS_KEY: env.S3_IT_SECRET, S3_BUCKET: env.S3_IT_BUCKET || "s3it", S3_REGION: env.S3_IT_REGION || "auto" } as NodeJS.ProcessEnv);
const pct = (xs: number[], p: number) => [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(xs.length * p))]!;

describe.skipIf(!REAL)("carga do armazenamento S3", () => {
  it("assinatura: 5.000 URLs de leitura", async () => {
    const o = new S3Objects((cfg as { s3: never }).s3);
    const t = performance.now();
    for (let i = 0; i < 5000; i++) o.presignGet(`11111111-1111-4111-8111-111111111111/${i}/original.mp4`, 600);
    const ms = performance.now() - t;
    console.log("CARGA", JSON.stringify({ teste: "presign_5000", ms: Math.round(ms), por_url_us: Math.round((ms / 5000) * 1000) }));
    expect(ms).toBeLessThan(5000);
  });

  it("12 envios multipart simultâneos (12 MiB cada, 3 partes em paralelo por envio)", async () => {
    __resetUploadRateLimit();
    const size = Math.round(PART_SIZE * 1.5);
    const data = Buffer.alloc(size, 5);
    const o = new S3Objects((cfg as { s3: never }).s3);
    const t0 = performance.now();
    const times: number[] = [];
    const paths: string[] = [];
    await Promise.all(Array.from({ length: 12 }, async (_, k) => {
      const ws = crypto.randomUUID();
      const p = `${ws}/m${k}/original.mp4`;
      paths.push(p);
      const client = { rpc: async () => ({ data: { workspace_id: ws, backend: "s3", kind: "original", size_bytes: size, mime: "video/mp4" }, error: null }) };
      const call = (b: object) => handleStorageUpload(client, `u${k}`, { path: p, ...b }, cfg);
      const s = performance.now();
      const c = await call({ action: "mp_create" });
      const uploadId = String(c.body.uploadId);
      const urls = (await call({ action: "mp_sign", uploadId, parts: [1, 2] })).body.urls as Record<string, string>;
      await Promise.all([1, 2].map(async (n) => {
        const r = await fetch(urls[n]!, { method: "PUT", body: data.subarray((n - 1) * PART_SIZE, Math.min(size, n * PART_SIZE)) });
        expect(r.ok).toBe(true);
      }));
      const done = await call({ action: "mp_complete", uploadId });
      expect(done.body).toMatchObject({ ok: true, size });
      times.push(performance.now() - s);
    }));
    const total = performance.now() - t0;
    const mb = (12 * size) / 1024 / 1024;
    console.log("CARGA", JSON.stringify({ teste: "multipart_12x12MiB", total_ms: Math.round(total), mib_s: Math.round((mb / (total / 1000)) * 10) / 10, p50_ms: Math.round(pct(times, 0.5)), p95_ms: Math.round(pct(times, 0.95)) }));
    for (const p of paths) expect(await o.size(p)).toBe(size);
    await o.remove(paths);
  }, 120_000);

  it("leitura em migração: 100 páginas da Biblioteca (24 itens) com conferência HEAD no S3", async () => {
    const ws = crypto.randomUUID();
    const o = new S3Objects((cfg as { s3: never }).s3);
    const paths = Array.from({ length: 24 }, (_, i) => `${ws}/m${i}/thumb.jpg`);
    await Promise.all(paths.slice(0, 12).map((p) => o.putObject(p, new Uint8Array([1, 2, 3]), "image/jpeg")));
    const client = {
      from: () => ({ select: () => ({ in: async () => ({ data: [{ id: ws, storage_backend: "migrating" }] }) }) }),
      storage: { from: () => ({ createSignedUrls: async (ps: string[]) => ({ data: ps.map((p) => ({ path: p, signedUrl: `https://sb/${p}`, error: null })) }) }) },
    };
    const times: number[] = [];
    for (let batch = 0; batch < 10; batch++) {
      await Promise.all(Array.from({ length: 10 }, async () => {
        const s = performance.now();
        const out = await signReadUrls(client, paths, 600, cfg);
        times.push(performance.now() - s);
        expect(out.size).toBe(24);
        expect([...out.values()].filter((u) => u.includes("X-Amz-Signature"))).toHaveLength(12);
      }));
    }
    console.log("CARGA", JSON.stringify({ teste: "biblioteca_migracao_100x24", p50_ms: Math.round(pct(times, 0.5)), p95_ms: Math.round(pct(times, 0.95)), max_ms: Math.round(Math.max(...times)) }));
    await o.remove(paths.slice(0, 12));
  }, 120_000);
});
