// Testes da Edge Function delete-account.
// - Unitários: sempre rodam, sem rede.
// - Integração LOCAL: handle() + supabase-js real contra o Supabase LOCAL (GoTrue + Postgres com a migration 41),
//   com usuários descartáveis criados aqui. Nunca apontar para homologação ou produção.
// Rodar (integração):
//   SUPABASE_URL=http://127.0.0.1:54321 SUPABASE_ANON_KEY=... SUPABASE_SERVICE_ROLE_KEY=... \
//   SUPABASE_DB_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres \
//   deno test --node-modules-dir=none --allow-net --allow-env --allow-read supabase/functions/delete-account/index.test.ts
import postgres from "npm:postgres@3.4.9";
import { createClient } from "npm:@supabase/supabase-js@2.119.0";
import { handle, type Deps } from "./index.ts";

const assert = (c: unknown, m: string) => {
  if (!c) throw new Error("falhou: " + m);
};
const silent = () => {};
const post = (token?: string, body?: unknown) =>
  new Request("http://f/", {
    method: "POST",
    headers: token ? { authorization: `Bearer ${token}` } : {},
    body: body === undefined ? undefined : JSON.stringify(body),
  });

Deno.test("só POST; sem chaves = 503 sem detalhes; sem token = 401", async () => {
  const keys = { SUPABASE_URL: "http://x", SUPABASE_ANON_KEY: "a", SUPABASE_SERVICE_ROLE_KEY: "s" };
  let r = await handle(new Request("http://f/", { method: "GET" }), { env: (n) => (keys as Record<string, string>)[n], log: silent });
  assert(r.status === 405, "GET");
  r = await handle(post("t"), { env: () => undefined, log: silent });
  assert(r.status === 503 && (await r.json()).error === "not_configured", "sem chaves");
  r = await handle(post(), { env: (n) => (keys as Record<string, string>)[n], log: silent });
  assert(r.status === 401 && (await r.json()).error === "unauthorized", "sem token");
});

const URL_ = Deno.env.get("SUPABASE_URL");
const ANON = Deno.env.get("SUPABASE_ANON_KEY");
const SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
const DB = Deno.env.get("SUPABASE_DB_URL");
const local = !!(URL_ && ANON && SERVICE && DB && /^http:\/\/(127\.0\.0\.1|localhost)[:/]/.test(URL_) && /@(127\.0\.0\.1|localhost)[:/]/.test(DB));

Deno.test({
  name: "integração local: sem assinatura, assinatura ativa, proprietário, membro, falha intermediária e repetição",
  ignore: !local,
  sanitizeOps: false,
  sanitizeResources: false,
  fn: async () => {
    const sql = postgres(DB!, { max: 2 });
    const env = (n: string) => ({ SUPABASE_URL: URL_, SUPABASE_ANON_KEY: ANON, SUPABASE_SERVICE_ROLE_KEY: SERVICE } as Record<string, string | undefined>)[n];
    const logs: Record<string, unknown>[] = [];
    const deps: Deps = { env, log: (e) => logs.push(e) };
    const run = Date.now().toString(36);
    const created: string[] = [];

    async function newUser(tag: string) {
      const c = createClient(URL_!, ANON!, { auth: { persistSession: false, autoRefreshToken: false } });
      const email = `del-${tag}-${run}@exemplo.test`;
      const { data, error } = await c.auth.signUp({ email, password: `Teste-${crypto.randomUUID()}` });
      if (error || !data.session || !data.user) throw new Error("signUp local falhou: " + (error?.message ?? "sem sessão"));
      created.push(data.user.id);
      const asUser = createClient(URL_!, ANON!, {
        global: { headers: { Authorization: `Bearer ${data.session.access_token}` } },
        auth: { persistSession: false, autoRefreshToken: false },
      });
      return { id: data.user.id, email, token: data.session.access_token, db: asUser };
    }
    // deno-lint-ignore no-explicit-any
    async function workspaceOf(u: { db: any }, name: string) {
      const { data, error } = await u.db.rpc("create_workspace", { p_name: name, p_timezone: "America/Sao_Paulo" });
      if (error) throw new Error("create_workspace: " + error.message);
      return (Array.isArray(data) ? data[0] : data).id as string;
    }
    const exists = async (id: string) => (await sql`select 1 from auth.users where id = ${id}`).length === 1;
    // Assinatura simulada (nenhuma chamada à Stripe). synced: estado confirmado agora (como após webhook/releitura).
    const liveSub = (ws: string, cancel = false, status = "active", synced = true) =>
      sql`update public.subscriptions set provider = 'stripe', stripe_subscription_id = ${"sub_test_" + crypto.randomUUID()},
          provider_status = ${status}, cancel_at_period_end = ${cancel},
          provider_synced_at = ${synced ? sql`now()` : sql`now() - interval '2 hours'`},
          current_period_end = now() + interval '10 days' where workspace_id = ${ws}`;

    try {
      // 1. sem assinatura: exclui; workspace só dele some; arquivos entram na fila; registro sem e-mail
      const a = await newUser("a");
      const wsA = await workspaceOf(a, `Solo ${run}`);
      let r = await handle(post(a.token), deps);
      let body = await r.json();
      assert(r.status === 200 && body.deleted === true && !body.already, "sem assinatura: excluída " + JSON.stringify(body));
      assert(!(await exists(a.id)), "usuário removido");
      assert((await sql`select 1 from public.workspaces where id = ${wsA}`).length === 0, "workspace removido");
      assert((await sql`select 1 from public.storage_gc where prefix = ${wsA + "/"}`).length === 1, "arquivos na fila");
      const audit = await sql`select row_to_json(d)::text as t from app.account_deletions d
                               where user_ref = encode(sha256(convert_to(${a.id}::text, 'UTF8')), 'hex')`;
      assert(audit.length === 1 && !audit[0].t.includes(a.email) && !audit[0].t.includes(a.id), "registro sem dados pessoais");

      // 2. repetição (ex.: resposta perdida): JWT ainda válido, conta já não existe → concluída, sem erro
      r = await handle(post(a.token), deps);
      body = await r.json();
      assert(r.status === 200 && body.already === true, "repetição idempotente " + JSON.stringify(body));

      // 3. assinatura ativa simulada: 409 sem apagar nada; após cancelar (fim do período), conclui
      const b = await newUser("b");
      const wsB = await workspaceOf(b, `Pago ${run}`);
      await liveSub(wsB);
      r = await handle(post(b.token), deps);
      body = await r.json();
      assert(r.status === 409 && body.error === "active_subscription" && body.workspaces?.[0] === `Pago ${run}`, "assinatura bloqueia");
      assert(await exists(b.id), "nada apagado com assinatura ativa");
      // em cancelamento, mas com pagamento pendente: continua bloqueado
      await liveSub(wsB, true, "past_due");
      r = await handle(post(b.token, { acknowledgePaidPeriod: true }), deps);
      assert(r.status === 409 && (await r.json()).error === "active_subscription", "past_due em cancelamento bloqueia");
      // em cancelamento sem confirmação recente com a Stripe
      await liveSub(wsB, true, "active", false);
      r = await handle(post(b.token, { acknowledgePaidPeriod: true }), deps);
      assert(r.status === 409 && (await r.json()).error === "subscription_unconfirmed", "sem confirmação recente bloqueia");
      // em cancelamento confirmado: exige reconhecer a perda do período pago
      await liveSub(wsB, true);
      r = await handle(post(b.token), deps);
      body = await r.json();
      assert(r.status === 409 && body.error === "paid_period_ack_required" && body.workspaces?.[0]?.name === `Pago ${run}` && body.workspaces?.[0]?.paidUntil, "pede confirmação do período pago");
      assert(await exists(b.id), "nada apagado sem confirmação");
      r = await handle(post(b.token, { acknowledgePaidPeriod: true }), deps);
      assert(r.status === 200 && !(await exists(b.id)), "com confirmação, exclui");

      // 4. proprietário único com membro: 409; o membro sai e o workspace (dos outros) continua
      const c = await newUser("c");
      const d = await newUser("d");
      const wsC = await workspaceOf(c, `Time ${run}`);
      await sql`insert into public.workspace_members (workspace_id, user_id, role) values (${wsC}, ${d.id}, 'editor')`;
      r = await handle(post(c.token), deps);
      body = await r.json();
      assert(r.status === 409 && body.error === "sole_owner", "proprietário único bloqueado");
      assert(await exists(c.id), "proprietário intacto");
      r = await handle(post(d.token), deps);
      assert(r.status === 200 && !(await exists(d.id)), "membro excluído");
      assert((await sql`select 1 from public.workspaces where id = ${wsC}`).length === 1, "workspace compartilhado preservado");

      // 5. falha intermediária: a assinatura é ativada ENTRE a verificação e a exclusão (corrida).
      //    O banco recusa, a transação é desfeita (nada apagado) e a função devolve o motivo compreensível.
      const e = await newUser("e");
      const wsE = await workspaceOf(e, `Corrida ${run}`);
      const racing: Deps = {
        ...deps,
        client: (u, k, o) => {
          const cl = createClient(u, k, o);
          if (k !== SERVICE) return cl;
          const real = cl.auth.admin.deleteUser.bind(cl.auth.admin);
          cl.auth.admin.deleteUser = async (id: string, soft?: boolean) => {
            await liveSub(wsE);
            return real(id, soft);
          };
          return cl;
        },
      };
      r = await handle(post(e.token), racing);
      body = await r.json();
      assert(r.status === 409 && body.error === "active_subscription", "corrida: recusa com motivo " + JSON.stringify(body));
      assert(await exists(e.id), "corrida: usuário intacto");
      assert((await sql`select 1 from public.workspaces where id = ${wsE}`).length === 1, "corrida: workspace intacto");
      assert((await sql`select 1 from public.profiles where id = ${e.id}`).length === 1, "corrida: perfil intacto");
      // nova tentativa após cancelar → conclui
      await liveSub(wsE, true);
      r = await handle(post(e.token, { acknowledgePaidPeriod: true }), deps);
      assert(r.status === 200 && !(await exists(e.id)), "nova tentativa conclui");

      // logs: nenhum id ou e-mail
      const text = JSON.stringify(logs);
      for (const u of [a, b, c, d, e]) assert(!text.includes(u.id) && !text.includes(u.email), "log sem dados pessoais");
    } finally {
      // limpeza apenas dos usuários descartáveis deste teste (banco local)
      for (const id of created) {
        await sql`update public.subscriptions s set cancel_at_period_end = true
                   from public.workspace_members m where m.workspace_id = s.workspace_id and m.user_id = ${id}`.catch(() => {});
        await sql`delete from public.workspace_members where user_id <> ${id} and workspace_id in
                   (select workspace_id from public.workspace_members where user_id = ${id})`.catch(() => {});
        await sql`delete from auth.users where id = ${id}`.catch(() => {});
      }
      await sql.end();
    }
  },
});
