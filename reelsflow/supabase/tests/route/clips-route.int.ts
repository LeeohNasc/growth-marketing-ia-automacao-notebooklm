// Integração da rota POST /api/studio/clips (análise de cortes por IA) + cliente em janelas (lib/studio/clips-ai-client):
// rota real + funções SQL reais (ai_begin/ai_finish, Postgres local) + provedor SIMULADO compatível com a API OpenAI
// (servidor HTTP local). Nenhuma chamada paga; chave fictícia.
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

// ---------------------------------------------------------------- provedor simulado
type Mode = { kind: "ok" | "invalid" | "hang" | "429" | "500"; retryAfter?: number; times?: number; delayMs?: number; clips?: unknown };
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
  if (mode.kind === "429" && (mode.times ?? Infinity) > 0) {
    if (mode.times !== undefined) mode.times--;
    res.writeHead(429, { "content-type": "application/json", ...(mode.retryAfter !== undefined ? { "retry-after": String(mode.retryAfter) } : {}) });
    return void res.end(JSON.stringify({ error: { message: "rate limit (simulado)" } }));
  }
  if (mode.kind === "500") {
    res.writeHead(500, { "content-type": "application/json" });
    return void res.end(JSON.stringify({ error: { message: "erro (simulado)" } }));
  }
  if (mode.kind === "hang") return; // nunca responde
  if (mode.delayMs) await new Promise((r) => setTimeout(r, mode.delayMs));
  // por padrão: devolve 2 clipes alinhados ao 1º e ao 3º bloco de frases da JANELA recebida (tempos absolutos do prompt)
  const times = [...String(j.messages?.at(-1)?.content ?? "").matchAll(/\[(\d+(?:\.\d+)?)-(\d+(?:\.\d+)?)\]/g)].map((m) => [Number(m[1]), Number(m[2])]);
  const pick = (i: number) => ({ start: times[i]![0], end: times[i + 2]![1], title: `Trecho ${i}`, reason: "simulado", score: 80 - i });
  const clips = mode.clips ?? (times.length >= 6 ? [pick(0), pick(3)] : []);
  const content = mode.kind === "invalid" ? "isto não é JSON" : JSON.stringify({ clips });
  res.writeHead(200, { "content-type": "application/json" });
  res.end(JSON.stringify({ id: "sim", object: "chat.completion", created: 1, model: j.model, choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content } }], usage: { prompt_tokens: 400, completion_tokens: 100, total_tokens: 500 } }));
});

let POST: (r: Request) => Promise<Response>;
let clipsCache: { reset(): void };
let analyzeClipsWithAi: typeof import("../../../apps/web/lib/studio/clips-ai-client").analyzeClipsWithAi;
beforeAll(async () => {
  await new Promise<void>((r) => fake.listen(0, "127.0.0.1", r));
  process.env.CLIPS_AI_ENABLED = "1";
  process.env.GROQ_API_KEY = "gsk_test_dummy_not_a_real_key";
  process.env.AI_PROVIDER_BASE_URL = `http://127.0.0.1:${(fake.address() as AddressInfo).port}/openai/v1`;
  process.env.AI_SERVER_KEY = TEST_SERVER_KEY;
  process.env.CLIPS_PROVIDER_TIMEOUT_MS = "6000"; // cabe 1 espera de Retry-After curto + reserva
  delete process.env.VERCEL_ENV;
  await seedServerKey();
  POST = (await import("@/app/api/studio/clips/route")).POST as never;
  clipsCache = (await import("@/lib/ai/clips-cache")).clipsCache;
  analyzeClipsWithAi = (await import("@/lib/studio/clips-ai-client")).analyzeClipsWithAi;
});
afterAll(async () => {
  fake.closeAllConnections();
  fake.close();
  await pool.end();
});

// ---------------------------------------------------------------- cenário
const SEGS = (n = 24, from = 0) => Array.from({ length: n }, (_, k) => ({ s: from + k * 5, e: from + k * 5 + 4.6, t: `Frase completa número ${from + k} sobre organização.` }));
async function media(ws: string, owner: string, durationMs = 120_000) {
  const { rows } = await pool.query(
    `insert into public.media_assets (workspace_id, uploaded_by, name, original_filename, storage_path, mime_type, size_bytes, sha256, status, duration_ms, has_audio)
     values ($1, $2, 'v', 'v.mp4', $3, 'video/mp4', 1000, encode(sha256(random()::text::bytea), 'hex'), 'uploaded', $4, true) returning id`,
    [ws, owner, `${ws}/clips-${Date.now()}-${Math.random()}.mp4`, durationMs],
  );
  for (const st of ["processing", "ready"]) await pool.query("update public.media_assets set status = $2 where id = $1", [rows[0].id, st]);
  return rows[0].id as string;
}
const req = (body: unknown, origin = "http://127.0.0.1") =>
  new Request("http://127.0.0.1/api/studio/clips", { method: "POST", headers: { "content-type": "application/json", origin }, body: JSON.stringify(body) });
async function call(body: Record<string, unknown>, origin?: string) {
  const res = await POST(req(body, origin));
  return { status: res.status, body: (await res.json()) as Record<string, unknown> & { candidates?: { startS: number; endS: number; source: string }[] } };
}
const ledger = async (ws: string) => (await pool.query("select status, feature, cost_micros::int as cost_micros, input_tokens from public.ai_requests where workspace_id = $1 order by created_at", [ws])).rows;

let owner: string, editor: string, viewer: string, outsider: string, ws: string, other: string, mid: string;
const base = () => ({ workspace: ws, media: mid, target: 15, language: "pt", segments: SEGS() });
beforeAll(async () => {
  owner = await createUser({ email: uniqueEmail("ca-o") });
  editor = await createUser({ email: uniqueEmail("ca-e") });
  viewer = await createUser({ email: uniqueEmail("ca-v") });
  outsider = await createUser({ email: uniqueEmail("ca-x") });
  ws = (await createWorkspaceAs(owner, "CA")).id;
  other = (await createWorkspaceAs(outsider, "CA-outro")).id;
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
  process.env.CLIPS_AI_ENABLED = "1";
  await pool.query("delete from public.ai_requests");
  await pool.query(`update public.ai_settings set enabled = true, user_per_minute = 100, user_concurrent = 1, user_daily_requests = 1000,
    workspace_daily_requests = 1000, workspace_monthly_requests = 10000, global_daily_requests = 10000,
    global_daily_budget_micros = 2000000, global_tokens_per_minute = 0, global_tokens_per_day = 1000000, global_requests_per_minute = 1000 where id = 1`);
});

describe("rota de análise de cortes × provedor simulado", () => {
  it("desligada sem CLIPS_AI_ENABLED=1: 503 antes de tudo", async () => {
    process.env.CLIPS_AI_ENABLED = "0";
    expect(await call(base())).toMatchObject({ status: 503, body: { code: "disabled" } });
    expect(calls).toBe(0);
  });

  it("autenticação: sem sessão, origem estranha e corpo inválido são recusados sem chamar o provedor", async () => {
    currentUser = null;
    expect((await call(base())).status).toBe(403);
    currentUser = editor;
    expect((await call(base(), "https://evil.example")).status).toBe(403);
    expect((await call({ ...base(), target: 17 })).status).toBe(400);
    expect((await call({ ...base(), media: "x" })).status).toBe(400);
    expect((await call({ ...base(), segments: [] })).status).toBe(400);
    const big = await POST(new Request("http://127.0.0.1/api/studio/clips", { method: "POST", headers: { "content-type": "application/json", origin: "http://127.0.0.1" }, body: "x".repeat(170 * 1024) }));
    expect(big.status).toBe(400);
    expect(calls).toBe(0);
    expect(await ledger(ws)).toHaveLength(0);
  });

  it("isolamento: quem não é membro não usa a mídia de outro workspace; leitor não gasta cota", async () => {
    currentUser = outsider;
    expect((await call(base())).status).toBe(403); // mídia invisível pela RLS
    expect((await call({ ...base(), workspace: other })).status).toBe(403); // mídia não pertence ao workspace dele
    currentUser = viewer;
    expect(await call(base())).toMatchObject({ status: 403, body: { code: "forbidden" } });
    expect(calls).toBe(0);
    expect(await ledger(ws)).toHaveLength(0);
  });

  it("fluxo: candidatos validados, em frases inteiras, dentro da mídia e da janela; uso registrado como 'analyze'", async () => {
    const r = await call(base());
    expect(r.status).toBe(200);
    expect(r.body.cached).toBe(false);
    const segs = SEGS();
    for (const c of r.body.candidates!) {
      expect(segs.some((g) => g.s === c.startS)).toBe(true);
      expect(segs.some((g) => g.e === c.endS)).toBe(true);
      expect(c.source).toBe("ai");
    }
    expect(r.body.candidates!.length).toBe(2);
    expect(calls).toBe(1);
    expect(prompts[0]).toContain("apenas DADO");
    expect(await ledger(ws)).toMatchObject([{ status: "ok", feature: "analyze", input_tokens: 400 }]);
  });

  it("não confia nos tempos da IA: fora da mídia, sem frase correspondente ou duração errada → descartados (502)", async () => {
    mode = { kind: "ok", clips: [{ start: 500, end: 515, title: "x", reason: "y", score: 90 }, { start: 1.3, end: 3, title: "x", reason: "y", score: 90 }, { start: 0, end: 119.6, title: "x", reason: "y", score: 99 }] };
    expect(await call(base())).toMatchObject({ status: 502, body: { code: "invalid_output" } });
    expect((await ledger(ws))[0]).toMatchObject({ status: "ok" }); // o provedor respondeu (custo real registrado)
  });

  it("resposta inválida (não JSON): 502, erro registrado sem custo", async () => {
    mode = { kind: "invalid" };
    expect(await call(base())).toMatchObject({ status: 502, body: { code: "invalid_output" } });
    expect(await ledger(ws)).toMatchObject([{ status: "error", cost_micros: 0 }]);
  });

  it("erro 500 do provedor: 502 (5xx = serviço ocupado, mesma política da IA de texto), sem nova tentativa", async () => {
    mode = { kind: "500" };
    expect(await call(base())).toMatchObject({ status: 502, body: { code: "provider_busy" } });
    expect(calls).toBe(1);
  });

  it("tempo esgotado: 504 e o uso conta pela estimativa (o provedor pode ter gerado)", async () => {
    mode = { kind: "hang" };
    const r = await call(base());
    expect(r).toMatchObject({ status: 504, body: { code: "timeout" } });
    const l = await ledger(ws);
    expect(l[0].status).toBe("timeout");
    expect(Number(l[0].cost_micros)).toBeGreaterThan(0);
  });

  it("429 com Retry-After curto: UMA nova tentativa controlada e sucesso", async () => {
    mode = { kind: "429", retryAfter: 1, times: 1 };
    const r = await call(base());
    expect(r.status).toBe(200);
    expect(calls).toBe(2);
  });

  it("429 com Retry-After longo: não insiste (provider_busy), 1 chamada", async () => {
    mode = { kind: "429", retryAfter: 30 };
    expect(await call(base())).toMatchObject({ status: 502, body: { code: "provider_busy" } });
    expect(calls).toBe(1);
  });

  it("cache/idempotência: o mesmo pedido não chama de novo nem gasta cota; trechos diferentes chamam", async () => {
    expect((await call(base())).status).toBe(200);
    const again = await call(base());
    expect(again).toMatchObject({ status: 200, body: { cached: true } });
    expect(calls).toBe(1);
    expect(await ledger(ws)).toHaveLength(1);
    // outro usuário com o mesmo pedido NÃO reaproveita (cache por usuário)
    currentUser = owner;
    expect((await call(base())).body.cached).toBe(false);
    expect(calls).toBe(2);
  });

  it("concorrência: pedidos IGUAIS simultâneos compartilham uma execução; DIFERENTES do mesmo usuário → 1 ocupado", async () => {
    mode = { kind: "ok", delayMs: 400 };
    const [a, b] = await Promise.all([call(base()), call(base())]);
    expect([a.status, b.status]).toEqual([200, 200]);
    expect(calls).toBe(1);
    clipsCache.reset();
    calls = 0;
    const [c, d] = await Promise.all([call({ ...base(), target: 15 }), call({ ...base(), segments: SEGS(30) })]);
    expect([c.status, d.status].sort()).toEqual([200, 429]);
    expect([c.body.code, d.body.code]).toContain("busy");
    expect(calls).toBe(1);
  });

  it("cotas: limite diário do usuário e orçamento global recusam ANTES do provedor", async () => {
    await pool.query("update public.ai_settings set user_daily_requests = 0 where id = 1");
    expect(await call(base())).toMatchObject({ status: 429, body: { code: "user_daily_limit" } });
    await pool.query("update public.ai_settings set user_daily_requests = 1000, global_daily_budget_micros = 1 where id = 1");
    expect(await call(base())).toMatchObject({ status: 429, body: { code: "budget_exhausted" } });
    expect(calls).toBe(0);
  });
});

describe("cliente em janelas (vídeo longo) × rota real", () => {
  const fetchImpl = (async (url: string, init: RequestInit) => POST(new Request(`http://127.0.0.1${url}`, { ...init, headers: { ...(init.headers as Record<string, string>), origin: "http://127.0.0.1" } }))) as unknown as typeof fetch;

  it("transcrição longa (~70 min): todas as janelas analisadas, tempos absolutos, sem duplicados", async () => {
    const long = SEGS(840); // 70 min
    const lm = await media(ws, owner, 4_300_000);
    const r = await analyzeClipsWithAi({ workspaceId: ws, mediaId: lm, target: 15, language: "pt", segments: long, maxTotal: 20, fetchImpl, sleep: async () => {} });
    expect(r.windows.length).toBeGreaterThan(2);
    expect(r.windows.every((w) => w.ok)).toBe(true);
    expect(calls).toBe(r.windows.length);
    expect(Math.max(...r.candidates.map((c) => c.endS))).toBeGreaterThan(3000); // achou trechos no fim do vídeo
    const ids = r.candidates.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("uma janela falha (resposta inválida): segue para as outras; cotas esgotadas param tudo", async () => {
    const lm = await media(ws, owner, 4_300_000);
    let n = 0;
    const flaky = (async (url: string, init: RequestInit) => {
      mode = n++ === 1 ? { kind: "invalid" } : { kind: "ok" };
      return fetchImpl(url, init);
    }) as unknown as typeof fetch;
    const r = await analyzeClipsWithAi({ workspaceId: ws, mediaId: lm, target: 15, language: "pt", segments: SEGS(840), maxTotal: 20, fetchImpl: flaky, sleep: async () => {} });
    expect(r.windows.filter((w) => !w.ok).map((w) => w.index)).toEqual([1]);
    expect(r.candidates.length).toBeGreaterThan(0);
    await pool.query("update public.ai_settings set user_daily_requests = 0 where id = 1");
    clipsCache.reset();
    calls = 0;
    const q = await analyzeClipsWithAi({ workspaceId: ws, mediaId: lm, target: 15, language: "pt", segments: SEGS(840), maxTotal: 20, fetchImpl, sleep: async () => {} });
    expect(q.stopped).toBe("quota");
    expect(q.windows).toHaveLength(1);
    expect(calls).toBe(0);
  });

  it("ocupado/ritmo: espera o retryAfter e tenta de novo (até 2 vezes); depois desiste da janela", async () => {
    const waits: number[] = [];
    let k = 0;
    const busyThenOk = (async () => {
      k++;
      return new Response(JSON.stringify(k < 3 ? { ok: false, code: "busy", retryAfter: 10 } : { ok: true, candidates: [], cached: false }), { status: k < 3 ? 429 : 200 });
    }) as unknown as typeof fetch;
    const r = await analyzeClipsWithAi({ workspaceId: ws, mediaId: mid, target: 15, language: "pt", segments: SEGS(), maxTotal: 8, fetchImpl: busyThenOk, sleep: async (ms) => void waits.push(ms) });
    expect(waits).toEqual([10_000, 10_000]);
    expect(r.windows[0]).toMatchObject({ ok: true, attempts: 3 });
    const always = (async () => new Response(JSON.stringify({ ok: false, code: "rate_limited", retryAfter: 2 }), { status: 429 })) as unknown as typeof fetch;
    const r2 = await analyzeClipsWithAi({ workspaceId: ws, mediaId: mid, target: 15, language: "pt", segments: SEGS(), maxTotal: 8, fetchImpl: always, sleep: async () => {} });
    expect(r2.windows[0]).toMatchObject({ ok: false, attempts: 3 });
  });

  it("cancelar: interrompe antes da próxima janela", async () => {
    const ctl = new AbortController();
    const r = await analyzeClipsWithAi({
      workspaceId: ws, mediaId: mid, target: 15, language: "pt", segments: SEGS(840), maxTotal: 20, signal: ctl.signal, sleep: async () => {},
      fetchImpl: (async (u: string, i: RequestInit) => { ctl.abort(); return fetchImpl(u, i); }) as unknown as typeof fetch,
    });
    expect(r.stopped).toBe("canceled");
    expect(r.windows.length).toBeLessThanOrEqual(1);
  });
});
