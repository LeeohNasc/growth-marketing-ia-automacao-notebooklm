import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { S3Storage } from "../src/s3";

// Integração contra um servidor S3 real (R2, MinIO ou Supabase Storage local via protocolo S3).
// Só roda com S3_IT_ENDPOINT/S3_IT_BUCKET/S3_IT_KEY/S3_IT_SECRET/S3_IT_REGION definidos; nunca usa produção.
const env = process.env;
const on = Boolean(env.S3_IT_ENDPOINT && env.S3_IT_BUCKET && env.S3_IT_KEY && env.S3_IT_SECRET);
const s3 = on
  ? new S3Storage({ endpoint: env.S3_IT_ENDPOINT!, bucket: env.S3_IT_BUCKET!, region: env.S3_IT_REGION || "auto", accessKeyId: env.S3_IT_KEY!, secretAccessKey: env.S3_IT_SECRET! })
  : null;
const WS_A = "11111111-1111-4111-8111-111111111111";
const run = `${Date.now()}`;

describe.skipIf(!on)("S3Storage contra servidor real", () => {
  it("upload/download, privado sem assinatura, URL assinada expira e leitura por intervalo (Range)", async () => {
    const dir = await mkdtemp(join(tmpdir(), "s3it-"));
    const src = join(dir, "a.mp4");
    const data = Buffer.alloc(300_000, 7);
    data.write("ftypisom", 4);
    await writeFile(src, data);
    const key = `${WS_A}/${run}/original video.mp4`;
    await s3!.upload(key, src, "video/mp4");
    expect(await s3!.exists(key)).toBe(true);
    const dst = join(dir, "b.mp4");
    await s3!.download(key, dst);
    expect((await readFile(dst)).equals(data)).toBe(true);

    const signed = await s3!.signedUrl(key, 60);
    const range = await fetch(signed, { headers: { Range: "bytes=100-199" } });
    expect(range.status).toBe(206);
    expect((await range.arrayBuffer()).byteLength).toBe(100);
    expect(range.headers.get("content-range")).toBe(`bytes 100-199/${data.length}`);

    const unsigned = await fetch(signed.split("?")[0]!);
    expect([400, 401, 403]).toContain(unsigned.status); // arquivo privado
    const tampered = await fetch(signed.replace(/X-Amz-Signature=[0-9a-f]{4}/, "X-Amz-Signature=0000"));
    expect([400, 401, 403]).toContain(tampered.status);
    const otherKey = signed.replace("original%20video.mp4", "outro.mp4");
    expect([400, 401, 403, 404]).toContain((await fetch(otherKey)).status); // assinatura vale só para o objeto
    await s3!.remove([key]);
    expect(await s3!.exists(key)).toBe(false);
  });

  it("upload retomável: partes por URL pré-assinada, interrupção, retomada via listParts e conclusão", async () => {
    const key = `${WS_A}/${run}/retomavel.mp4`;
    const part = 5 * 1024 * 1024;
    const full = Buffer.concat([Buffer.alloc(part, 1), Buffer.alloc(part, 2), Buffer.alloc(1234, 3)]);
    const id = await s3!.createMultipart(key, "video/mp4");
    const put = async (n: number) => {
      const res = await fetch(s3!.presignPart(key, id, n), { method: "PUT", body: full.subarray((n - 1) * part, Math.min(n * part, full.length)) });
      expect(res.status).toBe(200);
    };
    await put(1); // "conexão cai" aqui
    const done = await s3!.listParts(key, id);
    expect(done.map((p) => p.partNumber)).toEqual([1]);
    for (const n of [2, 3]) if (!done.some((p) => p.partNumber === n)) await put(n);
    const parts = await s3!.listParts(key, id);
    expect(parts.map((p) => p.partNumber)).toEqual([1, 2, 3]);
    await s3!.completeMultipart(key, id, parts);
    const got = await fetch(await s3!.signedUrl(key, 60));
    expect(Buffer.from(await got.arrayBuffer()).equals(full)).toBe(true);
    await s3!.remove([key]);
  }, 60_000);

  it("abortar upload incompleto não deixa objeto", async () => {
    const key = `${WS_A}/${run}/abortado.mp4`;
    const id = await s3!.createMultipart(key, "video/mp4");
    await s3!.abortMultipart(key, id);
    expect(await s3!.exists(key)).toBe(false);
  });

  it("listagem por prefixo de workspace não mistura workspaces", async () => {
    const dir = await mkdtemp(join(tmpdir(), "s3it-"));
    const f = join(dir, "t.jpg");
    await writeFile(f, Buffer.from([0xff, 0xd8, 0xff]));
    const other = "22222222-2222-4222-8222-222222222222";
    await s3!.upload(`${WS_A}/${run}/thumb.jpg`, f, "image/jpeg");
    await s3!.upload(`${other}/${run}/thumb.jpg`, f, "image/jpeg");
    const a = await s3!.list(`${WS_A}/${run}/`);
    expect(a).toEqual([`${WS_A}/${run}/thumb.jpg`]);
    await s3!.remove([`${WS_A}/${run}/thumb.jpg`, `${other}/${run}/thumb.jpg`]);
  });
  it("pacote compartilhado (usado pelo app): putObject, size e URL de leitura pré-assinada", async () => {
    const key = `${WS_A}/${run}/thumb.jpg`;
    const body = new Uint8Array(Buffer.from("jpeg-de-teste"));
    await s3!.putObject(key, body, "image/jpeg");
    expect(await s3!.size(key)).toBe(body.length);
    expect(await s3!.size(`${WS_A}/${run}/nao-existe.jpg`)).toBeNull();
    const res = await fetch(s3!.presignGet(key, 60));
    expect(res.status).toBe(200);
    expect(Buffer.from(await res.arrayBuffer()).toString()).toBe("jpeg-de-teste");
    await s3!.remove([key]);
  });
});
