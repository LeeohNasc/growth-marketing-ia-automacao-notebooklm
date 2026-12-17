// Integração da rota POST /api/studio/transcribe: rota real + funções SQL reais (migration 43, Postgres local) +
// Groq SIMULADA (servidor HTTP local). Nenhuma chamada à Groq real; nenhuma chave real (valor fictício).
// O cliente Supabase é substituído por um adaptador que executa as mesmas consultas no Postgres com o papel do usuário
// (RLS ativa) e as RPCs como authenticated + chave do servidor (migration 44; sem service_role). O Storage é simulado
// por um mapa caminho → bytes (a RLS do bucket NÃO é exercitada aqui).
import { createHash } from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { TEST_SERVER_KEY, addMember, asUser, createUser, createWorkspaceAs, pool, seedServerKey, uniqueEmail } from "../src/helpers";

// ---------------------------------------------------------------- estado do "mundo"
let currentUser: string | null = null;
const storage = new Map<string, Uint8Array>();

type Filter = { col: string; op: "eq" | "is"; val: unknown };
function builder(table: string) {
  let cols = "*";
  const filters: Filter[] = [];
  const b = {
    select(c: string) {
      cols = c;
      return b;
    },
    eq(col: string, val: unknown) {
      filters.push({ col, op: "eq", val });
      return b;
    },
    is(col: string, val: null) {
      filters.push({ col, op: "is", val });
      return b;
    },
    async maybeSingle() {
      const params: unknown[] = [];
      const where = filters.map((f) => {
        if (f.op === "is") return `${f.col} is null`;
        params.push(f.val);
        return `${f.col} = $${params.length}`;
      });
      const sql = `select ${cols} from public.${table}${where.length ? ` where ${where.join(" and ")}` : ""} limit 1`;
      const rows = await asUser(currentUser, async (db) => (await db.query(sql, params)).rows);
      return { data: rows[0] ?? null, error: null };
    },
  };
  return b;
}
async function rpcAs(role: "authenticated", name: string, args: Record<string, unknown>) {
  const keys = Object.keys(args);
  const sql = `select public.${name}(${keys.map((k, i) => `${k} => $${i + 1}`).join(", ")}) as r`;
  const vals = keys.map((k) => (k === "p_segments" && args[k] != null ? JSON.stringify(args[k]) : args[k]));
  const c = await pool.connect();
  try {
    await c.query("begin");
    await c.query("select set_config('request.jwt.claim.sub', $1, true)", [currentUser]);
    await c.query(`set local role ${role}`);
    const r = (await c.query(sql, vals)).rows[0].r;
    await c.query("commit");
    return { data: r, error: null };
  } catch (e) {
    await c.query("rollback");
    return { data: null, error: { message: (e as Error).message, code: (e as { code?: string }).code } };
  } finally {
    c.release();
  }
}

vi.mock("@/lib/billing/server", () => ({ sameOrigin: () => true }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: currentUser ? { id: currentUser } : null } }) },
    from: (t: string) => builder(t),
    rpc: (n: string, a: Record<string, unknown>) => rpcAs("authenticated", n, a),
    storage: {
      from: () => ({
        download: async (path: string) => {
          const bytes = storage.get(path);
          return bytes ? { data: new Blob([bytes]), error: null } : { data: null, error: { message: "not found" } };
        },
      }),
    },
  }),
}));
// A rota NÃO usa mais o cliente admin (service_role): se tentar, o teste falha.
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => {
    throw new Error("service_role não deve ser usado pela rota de transcrição");
  },
}));

// ---------------------------------------------------------------- Groq simulada
type Seen = { auth: string | undefined; model: string; language: string; format: string; fileSha: string; fileName: string };
const seen: Seen[] = [];
let reply: { status: number; body: unknown; hang?: boolean; drop?: boolean } = { status: 200, body: {} };
const groq = http.createServer(async (req, res) => {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  const form = await new Request("http://x", { method: "POST", headers: { "content-type": req.headers["content-type"]! }, body: Buffer.concat(chunks) }).formData();
  const file = form.get("file") as File;
  seen.push({
    auth: req.headers.authorization,
    model: String(form.get("model")),
    language: String(form.get("language")),
    format: String(form.get("response_format")),
    fileSha: createHash("sha256").update(new Uint8Array(await file.arrayBuffer())).digest("hex"),
    fileName: file.name,
  });
  if (reply.hang) return; // nunca responde: a rota precisa abortar pelo tempo limite
  if (reply.drop) return void req.socket.destroy(); // conexão cai sem resposta
  res.writeHead(reply.status, { "content-type": "application/json" });
  res.end(JSON.stringify(reply.body));
});

const VERBOSE = (dur = 7.9) => ({
  task: "transcribe",
  language: "portuguese",
  duration: dur,
  text: "Olá mundo. Teste simulado.",
  segments: [
    { id: 0, start: 0, end: 2.4, text: " Olá mundo." },
    { id: 1, start: 2.4, end: 5.1, text: " Teste simulado." },
  ],
});

let POST: (r: Request) => Promise<Response>;
beforeAll(async () => {
  await new Promise<void>((r) => groq.listen(0, "127.0.0.1", r));
  process.env.TRANSCRIBE_ENABLED = "1";
  process.env.GROQ_API_KEY = "gsk_test_dummy_not_a_real_key";
  process.env.TRANSCRIBE_PROVIDER_BASE_URL = `http://127.0.0.1:${(groq.address() as AddressInfo).port}/openai/v1`;
  process.env.AI_SERVER_KEY = TEST_SERVER_KEY;
  process.env.TRANSCRIBE_PROVIDER_TIMEOUT_MS = "800";
  delete process.env.VERCEL_ENV;
  await seedServerKey();
  POST = (await import("@/app/api/studio/transcribe/route")).POST as never;
});
afterAll(async () => {
  groq.closeAllConnections();
  groq.close();
  await pool.end();
});

// ---------------------------------------------------------------- cenário
let seq = 0;
async function media(ws: string, owner: string, opts: { bytes?: Uint8Array; storedBytes?: Uint8Array; mime?: string; size?: number; durationMs?: number } = {}) {
  seq++;
  const bytes = opts.bytes ?? new TextEncoder().encode(`video-simulado-${seq}-${Date.now()}`);
  const sha = createHash("sha256").update(bytes).digest("hex");
  const path = `${ws}/route-${seq}-${Date.now()}.mp4`;
  const { rows } = await pool.query(
    `insert into public.media_assets (workspace_id, uploaded_by, name, original_filename, storage_path, mime_type, size_bytes, sha256, status, duration_ms, has_audio)
     values ($1, $2, 'v', 'v.mp4', $3, $4, $5, $6, 'uploaded', $7, true) returning id`,
    [ws, owner, path, opts.mime ?? "video/mp4", opts.size ?? bytes.length, sha, opts.durationMs ?? 8000],
  );
  for (const st of ["processing", "ready"]) await pool.query("update public.media_assets set status = $2 where id = $1", [rows[0].id, st]);
  storage.set(path, opts.storedBytes ?? bytes);
  return { id: rows[0].id as string, sha };
}
async function call(ws: string, mediaId: string, language = "pt") {
  const res = await POST(
    new Request("http://127.0.0.1/api/studio/transcribe", {
      method: "POST",
      headers: { "content-type": "application/json", origin: "http://127.0.0.1" },
      body: JSON.stringify({ workspace: ws, media: mediaId, language }),
    }),
  );
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}
const counter = async () => Number((await pool.query("select total_seconds_used from public.transcribe_settings")).rows[0].total_seconds_used);
const job = async (mediaId: string) => (await pool.query("select status, error_code, billed_seconds, cost_micros from public.transcribe_jobs where media_id = $1 order by created_at desc limit 1", [mediaId])).rows[0];

let owner: string, editor: string, viewer: string, outsider: string, ws: string;
beforeAll(async () => {
  owner = await createUser({ email: uniqueEmail("rt-o") });
  editor = await createUser({ email: uniqueEmail("rt-e") });
  viewer = await createUser({ email: uniqueEmail("rt-v") });
  outsider = await createUser({ email: uniqueEmail("rt-x") });
  ws = (await createWorkspaceAs(owner, "RT")).id;
  await addMember(ws, editor, "editor");
  await addMember(ws, viewer, "viewer");
});
beforeEach(async () => {
  seen.length = 0;
  reply = { status: 200, body: VERBOSE() };
  currentUser = editor;
  await pool.query("delete from public.studio_transcripts");
  await pool.query("delete from public.transcribe_jobs");
  await pool.query("update public.ai_settings set enabled = true, global_daily_budget_micros = 2000000 where id = 1");
  await pool.query(`update public.transcribe_settings set enabled = true, user_per_minute = 60, user_concurrent = 1, global_requests_per_minute = 1000,
    total_seconds_cap = 600, total_seconds_used = 0 where id = 1`);
});

describe("rota de transcrição × Groq simulada", () => {
  it("sem TRANSCRIBE_ENABLED=1 responde 503 antes de tudo", async () => {
    process.env.TRANSCRIBE_ENABLED = "0";
    try {
      const m = await media(ws, owner);
      expect(await call(ws, m.id)).toMatchObject({ status: 503, body: { code: "disabled" } });
      expect(seen).toHaveLength(0);
    } finally {
      process.env.TRANSCRIBE_ENABLED = "1";
    }
  });

  it("banco com enabled=false: recusa sem reservar e sem chamar o provedor", async () => {
    await pool.query("update public.transcribe_settings set enabled = false where id = 1");
    const m = await media(ws, owner);
    expect(await call(ws, m.id)).toMatchObject({ status: 503, body: { code: "disabled" } });
    expect(seen).toHaveLength(0);
    expect(await counter()).toBe(0);
  });

  it("fluxo completo: o provedor recebe EXATAMENTE os bytes da mídia; grava cache; 2ª chamada vem do cache sem custo", async () => {
    const m = await media(ws, owner);
    const r = await call(ws, m.id);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ ok: true, cached: false, duration_ms: 7900, segments: [{ s: 0, e: 2.4, t: "Olá mundo." }, { s: 2.4, e: 5.1, t: "Teste simulado." }] });
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ auth: "Bearer gsk_test_dummy_not_a_real_key", model: "whisper-large-v3-turbo", language: "pt", format: "verbose_json", fileSha: m.sha, fileName: "media.mp4" });
    expect(await job(m.id)).toMatchObject({ status: "ok", billed_seconds: 10, cost_micros: "112" });
    expect(await counter()).toBe(10);
    const again = await call(ws, m.id);
    expect(again).toMatchObject({ status: 200, body: { ok: true, cached: true, transcript_id: r.body.transcript_id } });
    expect(seen).toHaveLength(1);
    expect(await counter()).toBe(10);
  });

  it("bytes no Storage diferentes da versão registrada → recusa, provedor não é chamado, nada vai ao cache", async () => {
    const m = await media(ws, owner, { storedBytes: new TextEncoder().encode("outro conteúdo") });
    expect(await call(ws, m.id)).toMatchObject({ status: 409, body: { code: "content_mismatch" } });
    expect(seen).toHaveLength(0);
    expect(await job(m.id)).toMatchObject({ status: "error", error_code: "content_mismatch" });
    expect(Number((await pool.query("select count(*) from public.studio_transcripts")).rows[0].count)).toBe(0);
  });

  it("provedor 429 e 500: erro registrado, sem transcrição, sem nova tentativa", async () => {
    const a = await media(ws, owner);
    reply = { status: 429, body: { error: { message: "rate" } } };
    expect(await call(ws, a.id)).toMatchObject({ status: 503, body: { code: "provider_busy" } });
    expect(await job(a.id)).toMatchObject({ status: "error", error_code: "http_429" });
    const b = await media(ws, owner);
    reply = { status: 500, body: {} };
    expect(await call(ws, b.id)).toMatchObject({ status: 502, body: { code: "provider_error" } });
    expect(seen).toHaveLength(2);
  });

  it("resposta mais longa que a mídia ou malformada não entra no cache", async () => {
    const a = await media(ws, owner);
    reply = { status: 200, body: VERBOSE(30) };
    expect(await call(ws, a.id)).toMatchObject({ status: 422, body: { code: "duration_mismatch" } });
    const b = await media(ws, owner);
    reply = { status: 200, body: { duration: 3 } };
    expect(await call(ws, b.id)).toMatchObject({ status: 502, body: { code: "invalid_output" } });
    expect(Number((await pool.query("select count(*) from public.studio_transcripts")).rows[0].count)).toBe(0);
  });

  it("permissões: sem sessão, viewer e quem é de fora não transcrevem", async () => {
    const m = await media(ws, owner);
    currentUser = null;
    expect(await call(ws, m.id)).toMatchObject({ status: 403 });
    currentUser = viewer;
    expect(await call(ws, m.id)).toMatchObject({ status: 403, body: { code: "forbidden" } });
    currentUser = outsider;
    expect(await call(ws, m.id)).toMatchObject({ status: 409, body: { code: "media_unavailable" } });
    expect(seen).toHaveLength(0);
    expect(await counter()).toBe(0);
  });

  it("teto acumulado: pedido que passaria do teto é recusado antes do provedor", async () => {
    await pool.query("update public.transcribe_settings set total_seconds_used = 595 where id = 1");
    const m = await media(ws, owner);
    expect(await call(ws, m.id)).toMatchObject({ status: 429, body: { code: "total_limit", limit: 600, used: 595 } });
    expect(seen).toHaveLength(0);
  });

  it("arquivo > 24 MB e formato não aceito (.mov) são recusados sem reservar", async () => {
    const big = await media(ws, owner, { size: 25 * 1024 * 1024 });
    expect(await call(ws, big.id)).toMatchObject({ status: 413, body: { code: "file_too_large" } });
    const mov = await media(ws, owner, { mime: "video/quicktime" });
    expect(await call(ws, mov.id)).toMatchObject({ status: 415, body: { code: "unsupported_format" } });
    expect(seen).toHaveLength(0);
    expect(await counter()).toBe(0);
  });

  // ------------------------------------------------ B4 (auditoria M5): casos que faltavam
  it("sem AI_SERVER_KEY no servidor: not_configured, sem reservar e sem chamar o provedor", async () => {
    const saved = process.env.AI_SERVER_KEY;
    delete process.env.AI_SERVER_KEY;
    try {
      const m = await media(ws, owner);
      expect(await call(ws, m.id)).toMatchObject({ body: { code: "not_configured" } });
      expect(seen).toHaveLength(0);
      expect(await counter()).toBe(0);
    } finally {
      process.env.AI_SERVER_KEY = saved;
    }
  });

  it("chave do servidor errada: o banco recusa, nada reservado, provedor não chamado", async () => {
    const saved = process.env.AI_SERVER_KEY;
    process.env.AI_SERVER_KEY = "chave-errada-chave-errada-chave-errada-000";
    try {
      const m = await media(ws, owner);
      expect(await call(ws, m.id)).toMatchObject({ body: { ok: false } });
      expect(seen).toHaveLength(0);
      expect(await counter()).toBe(0);
      expect(await job(m.id)).toBeUndefined();
    } finally {
      process.env.AI_SERVER_KEY = saved;
    }
  });

  it("tempo limite do provedor: aborta, registra timeout, nada no cache", async () => {
    const m = await media(ws, owner);
    reply = { status: 200, body: {}, hang: true };
    const t0 = Date.now();
    expect(await call(ws, m.id)).toMatchObject({ body: { ok: false, code: "timeout" } });
    expect(Date.now() - t0).toBeLessThan(5000);
    expect(await job(m.id)).toMatchObject({ status: "error", error_code: "timeout" });
    expect(Number((await pool.query("select count(*) from public.studio_transcripts")).rows[0].count)).toBe(0);
  });

  it("conexão com o provedor cai sem resposta: erro registrado, sem nova tentativa", async () => {
    const m = await media(ws, owner);
    reply = { status: 200, body: {}, drop: true };
    expect(await call(ws, m.id)).toMatchObject({ body: { ok: false, code: "provider_error" } });
    expect(seen).toHaveLength(1);
    expect(await job(m.id)).toMatchObject({ status: "error", error_code: "provider_error" });
  });

  it("arquivo ausente no Storage: recusa sem chamar o provedor; job fechado com erro", async () => {
    const m = await media(ws, owner);
    for (const [k] of storage) if (k.includes(`route-${seq}-`)) storage.delete(k);
    expect(await call(ws, m.id)).toMatchObject({ body: { ok: false, code: "media_unavailable" } });
    expect(seen).toHaveLength(0);
    expect(await job(m.id)).toMatchObject({ status: "error", error_code: "storage_read" });
  });

  it("pedidos simultâneos do mesmo usuário: só 1 chega ao provedor (concorrência 1)", async () => {
    const ms = await Promise.all([media(ws, owner), media(ws, owner), media(ws, owner), media(ws, owner)]);
    reply = { status: 200, body: VERBOSE() };
    const rs = await Promise.all(ms.map((m) => call(ws, m.id)));
    const ok = rs.filter((r) => r.body.ok === true).length;
    const busy = rs.filter((r) => r.body.code === "busy").length;
    expect(ok).toBeGreaterThanOrEqual(1);
    expect(ok + busy).toBe(4);
    expect(seen.length).toBe(ok);
    expect(await counter()).toBe(10 * ok);
  });

  it("teto acumulado já atingido (600/600): recusa sem provedor e sem mudar o contador", async () => {
    await pool.query("update public.transcribe_settings set total_seconds_used = 600 where id = 1");
    const m = await media(ws, owner);
    expect(await call(ws, m.id)).toMatchObject({ status: 429, body: { code: "total_limit", limit: 600, used: 600 } });
    expect(seen).toHaveLength(0);
    expect(await counter()).toBe(600);
  });
});
