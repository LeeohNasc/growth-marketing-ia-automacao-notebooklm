// Zellon 5.2 · integração Apify com a API SIMULADA (servidor HTTP local que segue os formatos da documentação v2):
// rotas reais (/api/media/provider e webhook) + funções SQL reais (migration 50) + cliente Apify real.
// Nenhuma chamada à Apify de verdade; token e segredo fictícios.
import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { TEST_SERVER_KEY, addMember, asUser, createUser, createWorkspaceAs, pool, seedServerKey, uniqueEmail } from "../src/helpers";

let currentUser: string | null = null;
const SETOF = new Set(["provider_import_begin", "begin_media_import"]);
async function rpc(name: string, args: Record<string, unknown>) {
  const keys = Object.keys(args);
  const vals = keys.map((k) => (args[k] !== null && typeof args[k] === "object" ? JSON.stringify(args[k]) : args[k]));
  const call = `public.${name}(${keys.map((k, i) => `${k} => $${i + 1}`).join(", ")})`;
  const c = await pool.connect();
  try {
    await c.query("begin");
    if (currentUser) {
      await c.query("select set_config('request.jwt.claim.sub', $1, true)", [currentUser]);
      await c.query("set local role authenticated");
    } else await c.query("set local role anon");
    const rows = (await c.query(SETOF.has(name) ? `select * from ${call}` : `select ${call} as r`, vals)).rows;
    await c.query("commit");
    return { data: SETOF.has(name) ? rows[0] : rows[0].r, error: null };
  } catch (e) {
    await c.query("rollback");
    return { data: null, error: { message: (e as Error).message, code: (e as { code?: string }).code } };
  } finally {
    c.release();
  }
}
function from(table: string) {
  let cols = "*";
  const f: [string, unknown][] = [];
  const b = {
    select(c: string) { cols = c; return b; },
    eq(col: string, v: unknown) { f.push([col, v]); return b; },
    async maybeSingle() {
      const sql = `select ${cols} from public.${table}${f.length ? ` where ${f.map(([c], i) => `${c} = $${i + 1}`).join(" and ")}` : ""} limit 1`;
      const rows = await asUser(currentUser, async (db) => (await db.query(sql, f.map(([, v]) => v))).rows);
      return { data: rows[0] ?? null, error: null };
    },
  };
  return b;
}
vi.mock("@/lib/billing/server", () => ({ sameOrigin: (r: Request) => r.headers.get("origin") === "http://127.0.0.1" }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: currentUser ? { id: currentUser } : null } }) },
    from,
    rpc: (n: string, a: Record<string, unknown>) => rpc(n, a),
  }),
}));
const drives: string[] = [];
vi.mock("@/lib/import/drive", () => ({ drive: async (_s: unknown, _r: unknown, _w: string, id: string) => { drives.push(id); }, limitFor: async () => 50 * 1024 * 1024 }));
// "next/server" só é resolvível a partir de apps/web: o mock precisa do mesmo caminho absoluto que a rota importa.
const NEXT_SERVER = vi.hoisted(() => require("node:module").createRequire(`${__dirname}/../../../apps/web/package.json`).resolve("next/server") as string);
vi.mock(NEXT_SERVER, async (orig) => ({ ...(await orig<Record<string, unknown>>()), after: (fn: () => unknown) => { void fn(); } }));

// ---------------------------------------------------------------- Apify simulada (formatos da API v2)
type Mode = { start?: "ok" | "401" | "500" | "hang" | "bad"; status?: string; items?: unknown[]; cost?: number };
let mode: Mode = {};
const calls: { method: string; path: string; query: Record<string, string>; auth: string | undefined; body: unknown }[] = [];
let runSeq = 0;
const runs = new Map<string, { status: string; dataset: string }>();
const apify = http.createServer(async (req, res) => {
  const u = new URL(req.url!, "http://x");
  let body = "";
  for await (const c of req) body += c;
  calls.push({ method: req.method!, path: u.pathname, query: Object.fromEntries(u.searchParams), auth: req.headers.authorization, body: body ? JSON.parse(body) : null });
  const json = (code: number, d: unknown) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(d)); };
  const runObj = (id: string) => ({ data: { id, actId: "UUhJDfKJT2SsXdclR", status: runs.get(id)!.status, defaultDatasetId: runs.get(id)!.dataset, usageTotalUsd: mode.cost ?? 0.04, startedAt: new Date().toISOString() } });
  if (req.method === "POST" && /^\/v2\/actors\/[^/]+\/runs$/.test(u.pathname)) {
    if (mode.start === "401") return json(401, { error: { type: "token-not-provided" } });
    if (mode.start === "500") return json(500, { error: {} });
    if (mode.start === "hang") return; // nunca responde
    if (mode.start === "bad") { res.writeHead(201); return res.end("<html>"); }
    const id = `RUN${++runSeq}${Math.random().toString(36).slice(2, 10)}`;
    runs.set(id, { status: "RUNNING", dataset: `DS${String(runSeq).padStart(6, "0")}` });
    return json(201, runObj(id));
  }
  let m = /^\/v2\/actor-runs\/([A-Za-z0-9]+)(\/abort)?$/.exec(u.pathname);
  if (m && runs.has(m[1]!)) {
    if (m[2]) runs.get(m[1]!)!.status = "ABORTED";
    else if (mode.status) runs.get(m[1]!)!.status = mode.status;
    return json(200, runObj(m[1]!));
  }
  m = /^\/v2\/datasets\/([A-Za-z0-9]+)\/items$/.exec(u.pathname);
  if (m) return json(200, mode.items ?? []);
  json(404, { error: { type: "record-not-found" } });
});

const SECRET = "segredo-do-webhook-de-teste-0123456789";
let POST: (r: Request) => Promise<Response>;
let HOOK: (r: Request) => Promise<Response>;
const req = (body: unknown, origin = "http://127.0.0.1") =>
  new Request("http://127.0.0.1/api/media/provider", { method: "POST", headers: { "content-type": "application/json", origin }, body: JSON.stringify(body) });
const api = async (body: unknown) => { const r = await POST(req(body)); return { status: r.status, json: await r.json() }; };
const hook = async (body: unknown, secret: string | null = SECRET) => {
  const prev = currentUser;
  currentUser = null; // o webhook chega sem sessão de usuário
  try {
    const r = await HOOK(new Request("https://zellon.test/api/integrations/apify/webhook", { method: "POST", headers: { "content-type": "application/json", ...(secret ? { "x-zellon-webhook-secret": secret } : {}) }, body: JSON.stringify(body) }));
    return { status: r.status, json: await r.json() };
  } finally {
    currentUser = prev;
  }
};
const YT = (v: string) => `https://www.youtube.com/watch?v=${v}`;
const vid = () => (Math.random().toString(36).slice(2) + "abcdefghijk").slice(0, 11);
const fileOk = (v: string) => ({ id: v, input: YT(v), downloadedFileUrl: `https://api.apify.com/v2/key-value-stores/KVS123456/records/${v}.mp4` });
const row = async (id: string) => (await pool.query("select * from public.provider_imports where id = $1", [id])).rows[0];
const runIdOf = async (id: string) => (await row(id)).run_id as string;

let editor: string, viewer: string, other: string, ws: string, wsB: string;
const ENV = {
  APIFY_ENABLED: "true", APIFY_API_TOKEN: "apify_api_TOKEN_FICTICIO_123", APIFY_ACTOR_ID: "streamers/youtube-video-downloader",
  APIFY_MAX_COST_USD: "0.5", APIFY_WEBHOOK_SECRET: SECRET, NEXT_PUBLIC_SITE_URL: "https://zellon.test", AI_SERVER_KEY: TEST_SERVER_KEY,
  APIFY_TEST_APPROVE: "streamers/youtube-video-downloader", APIFY_REQUEST_TIMEOUT_MS: "800",
};
beforeAll(async () => {
  await new Promise<void>((r) => apify.listen(0, "127.0.0.1", r));
  Object.assign(process.env, ENV, { APIFY_API_BASE: `http://127.0.0.1:${(apify.address() as AddressInfo).port}` });
  await seedServerKey();
  await pool.query("update app.provider_settings set global_monthly_usd = 100");
  editor = await createUser({ email: uniqueEmail("apify-ed") });
  viewer = await createUser({ email: uniqueEmail("apify-vw") });
  other = await createUser({ email: uniqueEmail("apify-ot") });
  ws = (await createWorkspaceAs(editor, "Apify A")).id;
  wsB = (await createWorkspaceAs(other, "Apify B")).id;
  await addMember(ws, viewer, "viewer");
  for (const w of [ws, wsB]) await pool.query("insert into app.provider_workspace_budgets (workspace_id, monthly_usd) values ($1, 5) on conflict (workspace_id) do update set monthly_usd = 5", [w]);
  POST = (await import("@/app/api/media/provider/route")).POST as never;
  HOOK = (await import("@/app/api/integrations/apify/webhook/route")).POST as never;
});
afterAll(async () => {
  apify.close();
  await pool.end();
});
beforeEach(() => {
  Object.assign(process.env, ENV);
  mode = {};
  calls.length = 0;
  currentUser = editor;
});

describe("integração Apify (API simulada)", () => {
  it("desligada por padrão e enquanto o Actor não tiver autorização comprovada", async () => {
    delete process.env.APIFY_ENABLED;
    expect((await api({ workspace: ws, action: "status" })).json).toMatchObject({ available: false, reason: "disabled" });
    expect((await api({ workspace: ws, action: "start", url: YT(vid()) })).status).toBe(409);
    process.env.APIFY_ENABLED = "true";
    delete process.env.APIFY_TEST_APPROVE; // registro real: "unverified"
    expect((await api({ workspace: ws, action: "status" })).json).toMatchObject({ available: false, reason: "not_authorized" });
    process.env.APIFY_TEST_APPROVE = ENV.APIFY_TEST_APPROVE;
    process.env.APIFY_ACTOR_ID = "alguem/outro-actor";
    expect((await api({ workspace: ws, action: "status" })).json).toMatchObject({ available: false, reason: "actor_not_allowed" });
    process.env.APIFY_ACTOR_ID = ENV.APIFY_ACTOR_ID;
    delete process.env.APIFY_WEBHOOK_SECRET;
    expect((await api({ workspace: ws, action: "status" })).json).toMatchObject({ available: false, reason: "not_configured" });
    expect(calls).toHaveLength(0); // nada chegou ao provedor
    process.env.APIFY_WEBHOOK_SECRET = SECRET;
    const ok = await api({ workspace: ws, action: "status" });
    expect(ok.json).toEqual({ ok: true, available: true, reason: null });
    expect(JSON.stringify(ok.json)).not.toContain("TOKEN");
  });

  it("permissões e isolamento: sem sessão 401, viewer 403, outro workspace 404, origem estranha 403, link não-YouTube 422", async () => {
    currentUser = null;
    expect((await api({ workspace: ws, action: "status" })).status).toBe(401);
    currentUser = viewer;
    expect((await api({ workspace: ws, action: "start", url: YT(vid()) })).status).toBe(403);
    currentUser = other;
    expect((await api({ workspace: ws, action: "start", url: YT(vid()) })).status).toBe(404);
    currentUser = editor;
    expect((await POST(req({ workspace: ws, action: "status" }, "https://evil.test"))).status).toBe(403);
    expect((await api({ workspace: ws, action: "start", url: "https://vimeo.com/123" })).status).toBe(422);
    expect(calls).toHaveLength(0);
  });

  it("fluxo completo: execução assíncrona com teto de custo e webhook assinado → vídeo certo → transferência → Biblioteca", async () => {
    const v = vid();
    const s = await api({ workspace: ws, action: "start", url: YT(v) });
    expect(s.json).toEqual({ ok: true, id: expect.any(String), status: "running" });
    const start = calls.find((c) => c.method === "POST" && c.path.endsWith("/runs"))!;
    expect(start.path).toBe("/v2/actors/streamers~youtube-video-downloader/runs");
    expect(start.auth).toBe(`Bearer ${ENV.APIFY_API_TOKEN}`); // token só no cabeçalho
    expect(JSON.stringify(start.query)).not.toContain(ENV.APIFY_API_TOKEN);
    expect(Number(start.query.maxTotalChargeUsd)).toBe(0.5);
    expect(start.body).toMatchObject({ videos: [{ url: YT(v) }], storeInKVStore: true, preferredFormat: "mp4" });
    const hooks = JSON.parse(Buffer.from(start.query.webhooks!, "base64").toString());
    expect(hooks[0]).toMatchObject({ requestUrl: "https://zellon.test/api/integrations/apify/webhook", eventTypes: expect.arrayContaining(["ACTOR.RUN.SUCCEEDED", "ACTOR.RUN.FAILED"]) });
    expect(JSON.parse(hooks[0].headersTemplate)).toEqual({ "x-zellon-webhook-secret": SECRET });
    // pedir de novo o mesmo vídeo: mesmo pedido, nenhuma execução nova
    expect((await api({ workspace: ws, action: "start", url: `https://youtu.be/${v}` })).json.id).toBe(s.json.id);
    expect(calls.filter((c) => c.path.endsWith("/runs"))).toHaveLength(1);
    const run = await runIdOf(s.json.id);
    // webhook falso/sem segredo: recusado; corpo não é fonte de verdade (status relido do provedor)
    expect((await hook({ eventData: { actorRunId: run } }, null)).status).toBe(401);
    expect((await hook({ eventData: { actorRunId: run } }, "x".repeat(SECRET.length))).status).toBe(401);
    expect((await hook({ eventType: "ACTOR.RUN.SUCCEEDED", eventData: { actorRunId: run }, resource: { id: run, status: "SUCCEEDED" } })).json.status).toBe("running");
    mode = { status: "SUCCEEDED", items: [fileOk(v)], cost: 0.12 };
    expect((await hook({ eventType: "ACTOR.RUN.SUCCEEDED", eventData: { actorRunId: run } })).json.status).toBe("succeeded");
    expect((await hook({ eventType: "ACTOR.RUN.SUCCEEDED", eventData: { actorRunId: run } })).json.status).toBe("succeeded"); // reenvio idempotente
    expect(Number((await row(s.json.id)).cost_usd)).toBe(0.12);
    // poll: liga a transferência pelo Long Video Engine com o link validado
    const p = await api({ workspace: ws, action: "poll", id: s.json.id });
    expect(p.json.import.status).toBe("importing");
    expect(JSON.stringify(p.json)).not.toMatch(/key-value-stores|TOKEN|created_by/); // link do provedor e token nunca vão ao cliente
    const mi = (await row(s.json.id)).media_import_id;
    expect(drives).toContain(mi);
    // transferência concluída → pedido concluído com a mídia DESSA importação
    const m = (await pool.query(
      `insert into public.media_assets (workspace_id, uploaded_by, name, original_filename, storage_path, mime_type, size_bytes, sha256, status)
       values ($1, $2, 'yt', 'yt.mp4', $3, 'video/mp4', 1000, $4, 'uploaded') returning id`, [ws, editor, `${ws}/${crypto.randomUUID()}/original.mp4`, "f".repeat(64)])).rows[0].id;
    await pool.query("update public.media_imports set status = 'done', media_asset_id = $2, bytes_done = 1000, bytes_total = 1000 where id = $1", [mi, m]);
    const d = await api({ workspace: ws, action: "poll", id: s.json.id });
    expect(d.json).toMatchObject({ import: { status: "done", media_asset_id: m }, transfer: { status: "done", bytes_done: "1000" } });
    // outro workspace não enxerga o pedido
    currentUser = other;
    expect((await api({ workspace: wsB, action: "poll", id: s.json.id })).status).toBe(404);
  });

  it("vídeo errado, resultado ambíguo ou link fora do host permitido: falha e nada é importado", async () => {
    for (const items of [[fileOk("outroVideo1")], [fileOk("x"), fileOk("y")], [{ id: "", downloadedFileUrl: "https://evil.example/a.mp4" }]]) {
      const v = vid();
      if (items.length === 1 && (items[0] as { id: string }).id === "") (items[0] as { id: string }).id = v;
      const s = await api({ workspace: ws, action: "start", url: YT(v) });
      mode = { status: "SUCCEEDED", items };
      const st = (await api({ workspace: ws, action: "poll", id: s.json.id })).json.import;
      expect(st.status).toBe("failed");
      expect(["wrong_video", "invalid_result"]).toContain(st.error_code);
      expect((await row(s.json.id)).media_import_id).toBeNull();
      mode = {};
    }
  });

  it("falhas do provedor: execução FAILED/TIMED-OUT registra erro e custo; 401/500/resposta inválida/timeout na criação liberam o orçamento", async () => {
    const a = await api({ workspace: ws, action: "start", url: YT(vid()) });
    mode = { status: "TIMED-OUT", cost: 0.02 };
    expect((await api({ workspace: ws, action: "poll", id: a.json.id })).json.import).toMatchObject({ status: "failed", error_code: "provider_timeout", cost_usd: "0.0200" });
    for (const [start, code] of [["401", "provider_auth"], ["500", "provider_provider_error"], ["bad", "provider_bad_response"], ["hang", "provider_timeout"]] as const) {
      mode = { start };
      const t0 = Date.now();
      const r = await api({ workspace: ws, action: "start", url: YT(vid()) });
      expect(r).toMatchObject({ status: 502, json: { code } });
      expect(Date.now() - t0).toBeLessThan(5000); // timeout de requisição respeitado
    }
    const reserved = (await pool.query("select count(*)::int n from public.provider_imports where workspace_id = $1 and status in ('starting','running')", [ws])).rows[0].n;
    expect(reserved).toBe(0);
  });

  it("limite diário por workspace (10) é aplicado antes de chamar o provedor", async () => {
    const today = (await pool.query("select count(*)::int n from public.provider_imports where workspace_id = $1 and created_at > now() - interval '1 day'", [ws])).rows[0].n;
    expect(today).toBe(9); // pedidos dos cenários anteriores
    expect((await api({ workspace: ws, action: "start", url: YT(vid()) })).status).toBe(202); // 10º: permitido
    const n = calls.length;
    const r = await api({ workspace: ws, action: "start", url: YT(vid()) }); // 11º: bloqueado
    expect(r).toMatchObject({ status: 429, json: { code: "daily_limit" } });
    expect(calls.length).toBe(n);
  });

  it("cancelamento aborta a execução no provedor; prazo estourado aborta sozinho", async () => {
    const ws = (await createWorkspaceAs(editor, "Apify D")).id;
    await addMember(ws, viewer, "viewer");
    await pool.query("insert into app.provider_workspace_budgets (workspace_id, monthly_usd) values ($1, 5)", [ws]);
    const a = await api({ workspace: ws, action: "start", url: YT(vid()) });
    const run = await runIdOf(a.json.id);
    currentUser = viewer;
    expect((await api({ workspace: ws, action: "cancel", id: a.json.id })).status).toBe(403);
    currentUser = editor;
    expect((await api({ workspace: ws, action: "cancel", id: a.json.id })).status).toBe(200);
    expect(calls.some((c) => c.method === "POST" && c.path === `/v2/actor-runs/${run}/abort`)).toBe(true);
    expect((await row(a.json.id)).status).toBe("cancelled");
    const b = await api({ workspace: ws, action: "start", url: YT(vid()) });
    const runB = await runIdOf(b.json.id);
    await pool.query("update public.provider_imports set created_at = now() - interval '2 hours' where id = $1", [b.json.id]);
    const p = await api({ workspace: ws, action: "poll", id: b.json.id });
    expect(calls.some((c) => c.path === `/v2/actor-runs/${runB}/abort`)).toBe(true);
    expect(p.json.import).toMatchObject({ status: "failed", error_code: "provider_aborted" });
  });

  it("controle de custo por cliente: sem orçamento aprovado não chama o provedor", async () => {
    const wsC = (await createWorkspaceAs(editor, "Apify C")).id;
    const r = await api({ workspace: wsC, action: "start", url: YT(vid()) });
    expect(r).toMatchObject({ status: 402, json: { code: "budget" } });
    expect(calls).toHaveLength(0);
  });
});
