import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdtemp, rm, stat } from "node:fs/promises";
import path from "node:path";
import type { Db } from "./db";
import type { StorageAdapter } from "./storage";

/**
 * Cópia dos objetos de UM workspace entre Supabase Storage e S3/R2 (mig 56), nos dois sentidos.
 * - Fonte da verdade: a listagem do armazenamento de origem sob `{workspace}/` (originais, miniaturas, derivados,
 *   origens de cards) + conferência dos originais registrados em media_assets (tamanho e sha256).
 * - Integridade: cada objeto é baixado, enviado, BAIXADO DE NOVO do destino e comparado por sha256.
 * - Idempotente: objeto já presente no destino com o mesmo conteúdo = "skipped"; conteúdo diferente = "failed"
 *   (conflito para análise manual; nunca sobrescreve). Nada é apagado da origem.
 * - Registro em app.storage_migration_log; storage_set_backend recusa 's3' com cópia não verificada.
 */
export type CopyDirection = "to_s3" | "to_supabase";
export type CopyResult = { verified: number; skipped: number; failed: number; bytes: number; failures: { path: string; detail: string }[] };

async function sha256File(file: string) {
  const h = createHash("sha256");
  for await (const c of createReadStream(file)) h.update(c as Buffer);
  return h.digest("hex");
}
const mimeOf = (p: string) => (/\.jpe?g$/i.test(p) ? "image/jpeg" : /\.png$/i.test(p) ? "image/png" : /\.webp$/i.test(p) ? "image/webp" : /\.mov$/i.test(p) ? "video/quicktime" : /\.webm$/i.test(p) ? "video/webm" : /\.mp3$/i.test(p) ? "audio/mpeg" : /\.m4a$/i.test(p) ? "audio/mp4" : /\.json$/i.test(p) ? "application/json" : "video/mp4");
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export async function copyWorkspace(opts: {
  db: Db;
  from: StorageAdapter;
  to: StorageAdapter;
  workspaceId: string;
  direction: CopyDirection;
  tmpDir: string;
  dryRun?: boolean;
  concurrency?: number;
  log?: (msg: string) => void;
}): Promise<CopyResult & { planned: string[] }> {
  if (!UUID.test(opts.workspaceId)) throw new Error("workspace inválido");
  const prefix = `${opts.workspaceId}/`;
  const listed = (await opts.from.list(prefix)).filter((p) => p.startsWith(prefix) && !p.includes(".."));
  const { rows: expected } = await opts.db.query<{ path: string; size_bytes: string | null; sha256: string | null; kind: string }>(
    "select * from public.storage_expected_objects($1)", [opts.workspaceId]);
  const meta = new Map(expected.map((e) => [e.path, e]));
  const res: CopyResult & { planned: string[] } = { verified: 0, skipped: 0, failed: 0, bytes: 0, failures: [], planned: listed };
  const log = async (p: string, status: "verified" | "skipped" | "failed", size: number | null, sha: string | null, detail?: string) => {
    if (status === "failed") { res.failed++; res.failures.push({ path: p, detail: detail ?? "" }); }
    else if (status === "verified") res.verified++;
    else res.skipped++;
    await opts.db.query("select public.storage_log_copy($1, $2, $3, $4, $5, $6, $7)", [opts.workspaceId, p, opts.direction, size, sha, status, detail ?? null]);
  };
  // originais registrados que não estão na origem: registrar (sem isso a cópia ficaria "completa" faltando arquivo)
  const listedSet = new Set(listed);
  const missingOriginals = expected.filter((e) => e.kind === "original" && !listedSet.has(e.path));
  if (opts.dryRun) return res;
  for (const m of missingOriginals) {
    if (await opts.to.exists(m.path).catch(() => false)) continue; // já está no destino (ex.: enviado durante a migração)
    await log(m.path, "failed", null, null, "missing_in_source");
  }

  const work = await mkdtemp(path.join(opts.tmpDir, "storage-copy-"));
  try {
    let i = 0;
    const one = async (p: string) => {
      const a = path.join(work, `${i}-a`), b = path.join(work, `${i++}-b`);
      try {
        await opts.from.download(p, a);
        const size = (await stat(a)).size;
        const sha = await sha256File(a);
        const m = meta.get(p);
        if (m?.sha256 && m.kind === "original" && m.sha256 !== sha) {
          // o original na origem não confere com o registrado: não propaga um arquivo corrompido
          return await log(p, "failed", size, sha, "source_sha_mismatch");
        }
        if (m?.size_bytes && Number(m.size_bytes) !== size) return await log(p, "failed", size, sha, "source_size_mismatch");
        if (await opts.to.exists(p)) {
          await opts.to.download(p, b);
          const same = (await sha256File(b)) === sha;
          return await log(p, same ? "skipped" : "failed", size, sha, same ? "already_present" : "conflict_in_destination");
        }
        await opts.to.upload(p, a, mimeOf(p));
        await opts.to.download(p, b);
        if ((await sha256File(b)) !== sha) return await log(p, "failed", size, sha, "destination_sha_mismatch");
        res.bytes += size;
        await log(p, "verified", size, sha);
      } catch (e) {
        await log(p, "failed", null, null, String(e).slice(0, 300));
      } finally {
        await rm(a, { force: true });
        await rm(b, { force: true });
      }
    };
    let next = 0;
    await Promise.all(Array.from({ length: Math.max(1, Math.min(opts.concurrency ?? 3, listed.length)) }, async () => {
      while (next < listed.length) await one(listed[next++]!);
    }));
  } finally {
    await rm(work, { recursive: true, force: true });
  }
  opts.log?.(`copy ${opts.direction} ${opts.workspaceId}: ${res.verified} verificados, ${res.skipped} já presentes, ${res.failed} falhas, ${res.bytes} bytes`);
  return res;
}

/**
 * Orquestra a migração de um workspace: supabase → migrating → (cópia) → s3 (só sem falhas).
 * Reversão: s3|migrating → reverting → (cópia de volta) → supabase.
 *
 * Corrida tratada: logo após a mudança de estado, instâncias com o estado antigo em cache (worker: 15 s) ou
 * envios já em andamento ainda podem gravar na ORIGEM. Por isso: espera `settleMs` antes da 1ª passada,
 * repete passadas até uma não encontrar nada novo e só troca o estado final sem envios pendentes no workspace.
 */
export async function migrateWorkspace(opts: Parameters<typeof copyWorkspace>[0] & {
  supabase: StorageAdapter; s3: StorageAdapter; mode: "migrate" | "revert"; settleMs?: number; maxPasses?: number; sleep?: (ms: number) => Promise<void>;
}) {
  const { db, workspaceId } = opts;
  const forward = opts.mode === "migrate";
  const copyOpts = { ...opts, from: forward ? opts.supabase : opts.s3, to: forward ? opts.s3 : opts.supabase, direction: (forward ? "to_s3" : "to_supabase") as "to_s3" | "to_supabase" };
  const state = async () => (await db.query<{ b: string }>("select storage_backend b from public.workspaces where id = $1", [workspaceId])).rows[0]?.b;
  if (opts.dryRun) return { ...(await copyWorkspace(copyOpts)), state: await state(), passes: 1, blocked: null as string | null };

  const cur = await state();
  if (forward && cur === "supabase") await db.query("select public.storage_set_backend($1, 'migrating', 'cópia iniciada')", [workspaceId]);
  if (!forward && (cur === "s3" || cur === "migrating")) await db.query("select public.storage_set_backend($1, 'reverting', 'reversão iniciada')", [workspaceId]);
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  await sleep(opts.settleMs ?? 30_000);

  const total = { verified: 0, skipped: 0, bytes: 0 };
  let passes = 0;
  let last: Awaited<ReturnType<typeof copyWorkspace>>;
  do {
    last = await copyWorkspace(copyOpts);
    passes++;
    total.verified += last.verified; total.skipped += last.skipped; total.bytes += last.bytes;
  } while (last.failed === 0 && last.verified > 0 && passes < (opts.maxPasses ?? 5));

  let blocked: string | null = null;
  if (last.failed > 0) blocked = "falhas na cópia";
  else if (last.verified > 0) blocked = "ainda chegando objetos novos na origem";
  else {
    const { rows } = await db.query<{ n: string }>("select count(*) n from public.media_assets where workspace_id = $1 and status = 'uploading'", [workspaceId]);
    if (Number(rows[0]?.n ?? 0) > 0) blocked = "envios em andamento no workspace";
  }
  if (!blocked) await db.query("select public.storage_set_backend($1, $2, $3)", [workspaceId, forward ? "s3" : "supabase", forward ? "cópia verificada" : "reversão verificada"]);
  else opts.log?.(`estado final adiado (${blocked}); rode de novo depois`);
  return { ...total, failed: last.failed, failures: last.failures, planned: last.planned, state: await state(), passes, blocked };
}
