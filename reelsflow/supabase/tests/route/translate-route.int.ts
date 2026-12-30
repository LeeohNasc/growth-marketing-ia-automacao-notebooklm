// Integração da rota POST /api/studio/captions-translate: rota real + ai_begin/ai_finish reais (Postgres local) +
// provedor SIMULADO compatível com a API OpenAI. Nenhuma chamada paga; chave fictícia.
import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { TEST_SERVER_KEY, addMember, asUser, createUser, createWorkspaceAs, pool, seedServerKey, uniqueEmail } from "../src/helpers";

let currentUser: string | null = null;
type Filter = { col: string; op: "eq" | "is"; val: unknown };
function builder(table: string) {
  let cols = "*";
  const filters: Filter[] = [];
  const b = {
    select(c: string) { cols = c; return b; },
    eq(col: string, val: unknown) { filters.push({ col, op: "eq", val }); return b; },
    is(col: string, val: null) { filters.push({ col, op: "is", val }); return b; },
    async maybeSingle() {
      const params: unknown[] = [];
      const where = filters.map((f) => (f.op === "is" ? `${f.col} is null` : (params.push(f.val), `${f.col} = $${params.length}`)));
      const sql = `select ${cols} from public.${table}${where.length ? ` where ${where.join(" and ")}` : ""} limit 1`;
      const rows = await asUser(currentUser, async (db) => (await db.query(sql, params)).rows);
      return { data: rows[0] ?? null, error: null };
    },
  };
  return b;
}
async function rpc(name: string, args: Record<string, unknown>) {
  const keys = Object.keys(args);
  const sql = `select public.${name}(${keys.map((k, i) => `${k} => $${i + 1}`).join(", ")}) as r`;
  const c = await pool.connect();
  try {
    await c.query("begin");
    await c.query("select set_config('request.jwt.claim.sub', $1, true)", [currentUser]);
    await c.query("set local role authenticated");
    const r = (await c.query(sql, keys.map((k) => args[k]))).rows[0].r;
    await c.query("commit");
    return { data: r, error: null };
  } catch (e) {
    await c.query("rollback");
    return { data: null, error: { message: (e as Error).message, code: (e as { code?: string }).code } };
  } finally {
    c.release();
  }
}
vi.mock("@/lib/billing/server", () => ({ sameOrigin: (r: Request) => r.headers.get("origin") === "http://127.0.0.1" }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: currentUser ? { id: currentUser } : null } }) },
    from: (t: string) => builder(t),
    rpc: (n: string, a: Record<string, unknown>) => rpc(n, a),
  }),
}));


// ---------------------------------------------------------------- provedor simulado (traduz prefixando "PT:")
type Mode = { kind: "ok" | "missing" | "invalid" | "500" };
let mode: Mode = { kind: "ok" };
let calls = 0;
const prompts: string[] = [];
const fake = http.createServer(async (req, res) => {
  if (req.url?.endsWith("/models")) {
    res.writeHead(200, { "content-type": "application/json" });
    return void res.end(JSON.stringify({ object: "list", data: [{ id: "openai/gpt-oss-20b" }, { id: "openai/gpt-oss-120b" }] }));
  }
  let body = "";
  for await (const c of req) body += c;
  calls++;
  const j = JSON.parse(body || "{}");
  prompts.push(JSON.stringify(j.messages ?? []));
  if (mode.kind === "500") {
    res.writeHead(500, { "content-type": "application/json" });
    return void res.end(JSON.stringify({ error: { message: "erro (simulado)" } }));
  }
  const user = String(j.messages?.at(-1)?.content ?? "");
  const inner = user.slice(user.indexOf("\n") + 1, user.lastIndexOf("\n"));
  const lines = (JSON.parse(inner) as { lines: { i: number; t: string }[] }).lines.map((l) => ({ i: l.i, t: `PT: ${l.t}` }));
  if (mode.kind === "missing") lines.pop();
  const content = mode.kind === "invalid" ? "não é JSON" : JSON.stringify({ lines: lines.reverse() });
  res.writeHead(200, { "content-type": "application/json" });
  res.end(JSON.stringify({ id: "sim", object: "chat.completion", created: 1, model: j.model, choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content } }], usage: { prompt_tokens: 300, completion_tokens: 200, total_tokens: 500 } }));
});

let POST: (r: Request) => Promise<Response>;
let clipsCache: { reset(): void };
beforeAll(async () => {
  await new Promise<void>((r) => fake.listen(0, "127.0.0.1", r));
  process.env.GROQ_API_KEY = "gsk_test_dummy_not_a_real_key";
  process.env.AI_PROVIDER_BASE_URL = `http://127.0.0.1:${(fake.address() as AddressInfo).port}/openai/v1`;
  process.env.AI_SERVER_KEY = TEST_SERVER_KEY;
  process.env.CLIPS_PROVIDER_TIMEOUT_MS = "6000";
  delete process.env.VERCEL_ENV;
  await seedServerKey();
  POST = (await import("@/app/api/studio/captions-translate/route")).POST as never;
  clipsCache = (await import("@/lib/ai/clips-cache")).clipsCache;
});
afterAll(async () => {
  await pool.query("update public.ai_settings set global_monthly_budget_micros = null where id = 1"); // não contamina as outras suítes
  fake.closeAllConnections();
  fake.close();
  await pool.end();
});

async function media(ws: string, owner: string) {
  const { rows } = await pool.query(
    `insert into public.media_assets (workspace_id, uploaded_by, name, original_filename, storage_path, mime_type, size_bytes, sha256, status, duration_ms, has_audio)
     values ($1, $2, 'v', 'v.mp4', $3, 'video/mp4', 1000, encode(sha256(random()::text::bytea), 'hex'), 'uploaded', 60000, true) returning id`,
    [ws, owner, `${ws}/tr-${Date.now()}-${Math.random()}.mp4`],
  );
  for (const st of ["processing", "ready"]) await pool.query("update public.media_assets set status = $2 where id = $1", [rows[0].id, st]);
  return rows[0].id as string;
}
async function call(body: Record<string, unknown>, origin = "http://127.0.0.1") {
  const res = await POST(new Request("http://127.0.0.1/api/studio/captions-translate", { method: "POST", headers: { "content-type": "application/json", origin }, body: JSON.stringify(body) }));
  return { status: res.status, body: (await res.json()) as Record<string, unknown> & { texts?: string[] } };
}
const ledger = async (ws: string) => (await pool.query("select status, feature, cost_micros::int as cost_micros from public.ai_requests where workspace_id = $1 order by created_at", [ws])).rows;

const KO = ["솔직히, 조금 귀찮기는 하지만,", "만들어 놓으면 굉장히 뿌듯한 삼겹살 김치말이.", "시작!"];
let owner: string, editor: string, viewer: string, outsider: string, ws: string, mid: string;
const base = () => ({ workspace: ws, media: mid, target: "pt", source: "ko", texts: KO });
beforeAll(async () => {
  owner = await createUser({ email: uniqueEmail("tr-o") });
  editor = await createUser({ email: uniqueEmail("tr-e") });
  viewer = await createUser({ email: uniqueEmail("tr-v") });
  outsider = await createUser({ email: uniqueEmail("tr-x") });
  ws = (await createWorkspaceAs(owner, "TR")).id;
  await createWorkspaceAs(outsider, "TR-outro");
  await addMember(ws, editor, "editor");
  await addMember(ws, viewer, "viewer");
  mid = await media(ws, owner);
});
beforeEach(async () => {
  mode = { kind: "ok" };
  calls = 0;
  prompts.length = 0;
  currentUser = editor;
  clipsCache.reset();
  await pool.query("delete from public.ai_requests");
  await pool.query(`update public.ai_settings set enabled = true, user_per_minute = 100, user_concurrent = 1, user_daily_requests = 1000,
    workspace_daily_requests = 1000, workspace_monthly_requests = 10000, global_daily_requests = 10000, global_monthly_budget_micros = null,
    global_daily_budget_micros = 2000000, global_tokens_per_minute = 0, global_tokens_per_day = 1000000, global_requests_per_minute = 1000 where id = 1`);
});

describe("rota de tradução de legendas × provedor simulado", () => {
  it("traduz o lote inteiro na ordem original (resposta fora de ordem é reordenada) e registra o custo como 'rewrite'", async () => {
    const r = await call(base());
    expect(r.status).toBe(200);
    expect(r.body.texts).toEqual(KO.map((t) => `PT: ${t}`));
    expect(calls).toBe(1);
    expect(prompts[0]).toContain("português do Brasil");
    expect(prompts[0]).toContain("coreano");
    const l = await ledger(ws);
    expect(l).toHaveLength(1);
    expect(l[0]).toMatchObject({ status: "ok", feature: "rewrite" });
    expect(l[0].cost_micros).toBeGreaterThan(0);
  });

  it("mesmo lote de novo: devolve o resultado já pago (sem nova chamada nem nova cobrança)", async () => {
    await call(base());
    const again = await call(base());
    expect(again).toMatchObject({ status: 200, body: { cached: true } });
    expect(calls).toBe(1);
    expect(await ledger(ws)).toHaveLength(1);
  });

  it("origem igual ao destino: devolve o texto sem chamar a IA", async () => {
    expect(await call({ ...base(), source: "pt" })).toMatchObject({ status: 200, body: { texts: KO } });
    expect(calls).toBe(0);
  });

  it("resposta incompleta, inválida ou erro do provedor: nada é devolvido para aplicar", async () => {
    for (const kind of ["missing", "invalid", "500"] as const) {
      clipsCache.reset();
      mode = { kind };
      const r = await call(base());
      expect(r.status).toBeGreaterThanOrEqual(500);
      expect(r.body.texts).toBeUndefined();
    }
  });

  it("segurança: sem sessão, origem estranha, entrada inválida, fora do workspace e leitor são recusados sem gastar", async () => {
    currentUser = null;
    expect((await call(base())).status).toBe(403);
    currentUser = editor;
    expect((await call(base(), "https://evil.example")).status).toBe(403);
    expect((await call({ ...base(), target: "ko" })).status).toBe(400);
    expect((await call({ ...base(), texts: [] })).status).toBe(400);
    expect((await call({ ...base(), source: "x; drop" })).status).toBe(400);
    expect((await call({ ...base(), texts: Array.from({ length: 101 }, () => "a") })).status).toBe(400);
    currentUser = outsider;
    expect((await call(base())).status).toBe(403);
    currentUser = viewer;
    expect((await call(base())).status).toBe(403);
    expect(calls).toBe(0);
    expect(await ledger(ws)).toHaveLength(0);
  });

  it("controle de custo: teto mensal global esgotado → 429 global_monthly_limit sem chamar o provedor", async () => {
    await pool.query("update public.ai_settings set global_monthly_budget_micros = 1 where id = 1");
    const r = await call(base());
    expect(r).toMatchObject({ status: 429, body: { code: "global_monthly_limit" } });
    expect(calls).toBe(0);
  });
});
