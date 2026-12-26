import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { RoutedStorage } from "../src/routed-storage";
import { S3Storage } from "../src/s3";
import { LocalStorage, type StorageAdapter } from "../src/storage";
import { copyWorkspace, migrateWorkspace } from "../src/storage-migrate";
import { makeDb } from "./db";

// Migração Supabase ⇄ S3 de um workspace (mig 56). "Supabase" = armazenamento local em disco; "S3" = servidor S3 real
// local quando S3_IT_* estiver definido (mesmo papel do R2), senão outro armazenamento em disco.
const db = makeDb(4);
const tmp = mkdtempSync(path.join(os.tmpdir(), "rf-mig-"));
const supa: StorageAdapter = new LocalStorage(mkdtempSync(path.join(os.tmpdir(), "rf-supa-")));
const env = process.env;
const realS3 = Boolean(env.S3_IT_ENDPOINT && env.S3_IT_KEY && env.S3_IT_SECRET);
const s3: StorageAdapter = realS3
  ? new S3Storage({ endpoint: env.S3_IT_ENDPOINT!, bucket: env.S3_IT_BUCKET || "s3it", region: env.S3_IT_REGION || "auto", accessKeyId: env.S3_IT_KEY!, secretAccessKey: env.S3_IT_SECRET! })
  : new LocalStorage(mkdtempSync(path.join(os.tmpdir(), "rf-s3-")));
const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");
let userId: string;

async function workspace() {
  const id = (await db.query<{ id: string }>("insert into public.workspaces (name, slug, created_by) values ('Mig', $1, $2) returning id", [`mig-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, userId])).rows[0]!.id;
  return id;
}
async function media(ws: string, content: Buffer, opts: { registeredSha?: string } = {}) {
  const id = (await db.query<{ id: string }>("select gen_random_uuid() id")).rows[0]!.id;
  const p = `${ws}/${id}/original.mp4`;
  await db.query(
    `insert into public.media_assets (id, workspace_id, uploaded_by, name, original_filename, storage_path, thumbnail_path, mime_type, size_bytes, sha256, status)
     values ($1, $2, $3, 'v', 'v.mp4', $4, $5, 'video/mp4', $6, $7, 'ready')`,
    [id, ws, userId, p, `${ws}/${id}/thumb.jpg`, content.length, opts.registeredSha ?? sha(content)],
  );
  const f = path.join(tmp, `${id}.bin`);
  writeFileSync(f, content);
  await supa.upload(p, f, "video/mp4");
  writeFileSync(f, Buffer.from(`thumb-${id}`));
  await supa.upload(`${ws}/${id}/thumb.jpg`, f, "image/jpeg");
  return { id, path: p };
}
const state = async (ws: string) => (await db.query("select storage_backend from public.workspaces where id = $1", [ws])).rows[0].storage_backend;
const read = async (s: StorageAdapter, p: string) => {
  const f = path.join(tmp, `r-${Math.random()}`);
  await s.download(p, f);
  return readFileSync(f);
};

beforeAll(async () => {
  userId = (await db.query<{ id: string }>("insert into auth.users (email, email_confirmed_at) values ($1, now()) returning id", [`mig-${Date.now()}@test.local`])).rows[0]!.id;
});
afterAll(async () => {
  await db.end();
  rmSync(tmp, { recursive: true, force: true });
});

describe(`migração de armazenamento por workspace (${realS3 ? "S3 real local" : "disco"})`, () => {
  it("simulação não copia nem muda estado; migração copia, verifica por sha256 e passa a 's3'", async () => {
    const ws = await workspace();
    const a = await media(ws, Buffer.alloc(300_000, 3));
    const b = await media(ws, Buffer.alloc(120_000, 9));
    const dry = await migrateWorkspace({ db, supabase: supa, s3, from: supa, to: s3, workspaceId: ws, direction: "to_s3", mode: "migrate", tmpDir: tmp, dryRun: true, settleMs: 0 });
    expect(dry.planned).toHaveLength(4);
    expect(await state(ws)).toBe("supabase");
    expect(await s3.exists(a.path)).toBe(false);

    const r = await migrateWorkspace({ db, supabase: supa, s3, from: supa, to: s3, workspaceId: ws, direction: "to_s3", mode: "migrate", tmpDir: tmp, settleMs: 0 });
    expect({ verified: r.verified, failed: r.failed, state: r.state }).toEqual({ verified: 4, failed: 0, state: "s3" });
    expect(sha(await read(s3, b.path))).toBe(sha(Buffer.alloc(120_000, 9)));
    expect(await supa.exists(a.path)).toBe(true); // origem preservada

    // repetir é seguro: tudo "já presente", nada sobrescrito
    const again = await copyWorkspace({ db, from: supa, to: s3, workspaceId: ws, direction: "to_s3", tmpDir: tmp });
    expect({ verified: again.verified, skipped: again.skipped, failed: again.failed }).toEqual({ verified: 0, skipped: 4, failed: 0 });
  });

  it("leitura roteada: durante a migração cai no Supabase para o que ainda não foi copiado; escrita nova vai ao S3", async () => {
    const ws = await workspace();
    const a = await media(ws, Buffer.alloc(50_000, 1));
    await db.query("select public.storage_set_backend($1, 'migrating')", [ws]);
    const routed = new RoutedStorage(supa, s3, db, 0);
    expect((await read(routed, a.path)).length).toBe(50_000); // só no Supabase
    const f = path.join(tmp, "novo.bin");
    writeFileSync(f, Buffer.from("derivado"));
    await routed.upload(`${ws}/${a.id}/derived.mp4`, f, "video/mp4");
    expect(await s3.exists(`${ws}/${a.id}/derived.mp4`)).toBe(true);
    expect(await supa.exists(`${ws}/${a.id}/derived.mp4`)).toBe(false);
    expect((await routed.list(`${ws}/`)).sort()).toEqual([`${ws}/${a.id}/derived.mp4`, a.path, `${ws}/${a.id}/thumb.jpg`].sort());
    await expect(routed.download(`../etc/passwd`, f)).rejects.toThrow(/invalid/);
  });

  it("original corrompido na origem: falha registrada, workspace NÃO passa a 's3'", async () => {
    const ws = await workspace();
    await media(ws, Buffer.alloc(10_000, 5), { registeredSha: "b".repeat(64) });
    const r = await migrateWorkspace({ db, supabase: supa, s3, from: supa, to: s3, workspaceId: ws, direction: "to_s3", mode: "migrate", tmpDir: tmp, settleMs: 0 });
    expect(r.failed).toBe(1);
    expect(r.failures[0]!.detail).toBe("source_sha_mismatch");
    expect(r.state).toBe("migrating");
    await expect(db.query("select public.storage_set_backend($1, 's3')", [ws])).rejects.toThrow(/unverified/);
  });

  it("conflito no destino nunca é sobrescrito", async () => {
    const ws = await workspace();
    const a = await media(ws, Buffer.alloc(8_000, 7));
    const f = path.join(tmp, "outro.bin");
    writeFileSync(f, Buffer.from("conteúdo diferente"));
    await s3.upload(a.path, f, "video/mp4");
    const r = await copyWorkspace({ db, from: supa, to: s3, workspaceId: ws, direction: "to_s3", tmpDir: tmp });
    expect(r.failures.map((x) => x.detail)).toContain("conflict_in_destination");
    expect((await read(s3, a.path)).toString()).toBe("conteúdo diferente");
  });

  it("reversão: traz de volta o que só existe no S3 e volta a 'supabase'", async () => {
    const ws = await workspace();
    const a = await media(ws, Buffer.alloc(20_000, 2));
    await migrateWorkspace({ db, supabase: supa, s3, from: supa, to: s3, workspaceId: ws, direction: "to_s3", mode: "migrate", tmpDir: tmp, settleMs: 0 });
    const routed = new RoutedStorage(supa, s3, db, 0);
    const f = path.join(tmp, "pos.bin");
    writeFileSync(f, Buffer.from("enviado depois da migração"));
    await routed.upload(`${ws}/${a.id}/late.mp4`, f, "video/mp4"); // só no S3
    const r = await migrateWorkspace({ db, supabase: supa, s3, from: supa, to: s3, workspaceId: ws, direction: "to_s3", mode: "revert", tmpDir: tmp, settleMs: 0 });
    expect({ failed: r.failed, state: r.state }).toEqual({ failed: 0, state: "supabase" });
    expect((await read(supa, `${ws}/${a.id}/late.mp4`)).toString()).toBe("enviado depois da migração");
    const audit = await db.query("select count(*)::int c from audit_logs where workspace_id = $1 and action = 'storage.backend_changed'", [ws]);
    expect(audit.rows[0].c).toBe(4); // supabase→migrating→s3→reverting→supabase
  });

  it("corrida: escrita atrasada na origem depois da listagem entra na 2ª passada; envio pendente adia o estado final", async () => {
    const ws = await workspace();
    const a = await media(ws, Buffer.alloc(30_000, 4));
    const late = `${ws}/${a.id}/tardio.mp4`;
    let lists = 0;
    // origem que recebe uma escrita logo depois da 1ª listagem (instância com estado antigo em cache)
    const racy: StorageAdapter = Object.assign(Object.create(Object.getPrototypeOf(supa)), supa, {
      list: async (prefix: string) => {
        const out = await supa.list(prefix);
        if (++lists === 1) { const f = path.join(tmp, "tardio.bin"); writeFileSync(f, Buffer.from("tardio")); await supa.upload(late, f, "video/mp4"); }
        return out;
      },
    });
    const slept: number[] = [];
    const r = await migrateWorkspace({ db, supabase: racy, s3, from: racy, to: s3, workspaceId: ws, direction: "to_s3", mode: "migrate", tmpDir: tmp, settleMs: 30_000, sleep: async (ms) => void slept.push(ms) });
    expect(slept).toEqual([30_000]); // espera o cache de 15 s expirar antes de copiar
    expect(r.passes).toBeGreaterThanOrEqual(2);
    expect({ state: r.state, blocked: r.blocked }).toEqual({ state: "s3", blocked: null });
    expect((await read(s3, late)).toString()).toBe("tardio");

    // envio em andamento no workspace: tudo copiado, mas o estado final espera
    const ws2 = await workspace();
    await media(ws2, Buffer.alloc(5_000, 6));
    await db.query(
      `insert into public.media_assets (workspace_id, uploaded_by, name, original_filename, storage_path, mime_type, size_bytes, sha256, status)
       values ($1::uuid, $2, 'u', 'u.mp4', $1::text || '/' || gen_random_uuid() || '/original.mp4', 'video/mp4', 10, $3, 'uploading')`,
      [ws2, userId, "c".repeat(64)],
    );
    const r2 = await migrateWorkspace({ db, supabase: supa, s3, from: supa, to: s3, workspaceId: ws2, direction: "to_s3", mode: "migrate", tmpDir: tmp, settleMs: 0 });
    expect({ state: r2.state, blocked: r2.blocked, failed: r2.failed }).toEqual({ state: "migrating", blocked: "envios em andamento no workspace", failed: 0 });
  });
});
