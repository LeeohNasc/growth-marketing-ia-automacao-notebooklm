import { createHmac } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { handleDeletionRequest, verifySignedRequest } from "../../../supabase/functions/meta-data-deletion/handler";
import { makeDb } from "./db";

/**
 * Callback de exclusão de dados da Meta: a MESMA lógica da Edge Function, com Postgres real
 * (public.meta_data_deletion). Assinaturas geradas aqui com um segredo de teste.
 */
const SECRET = "segredo-de-teste-do-app";
const db = makeDb(3);
const q = async (sql: string, p: unknown[] = []) => (await db.query(sql, p)).rows;
const b64url = (b: Buffer) => b.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
function signed(payload: Record<string, unknown>, secret = SECRET) {
  const enc = b64url(Buffer.from(JSON.stringify(payload)));
  return `${b64url(createHmac("sha256", secret).update(enc).digest())}.${enc}`;
}
const post = (body: string, extra: RequestInit = {}) =>
  new Request("http://edge.local/meta-data-deletion", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body, ...extra });
const logs: Record<string, unknown>[] = [];
const deps = (over: Partial<Parameters<typeof handleDeletionRequest>[1]> = {}) => ({
  appSecret: SECRET,
  deleteForUser: async (id: string) => (await q("select public.meta_data_deletion($1) as code", [id]))[0].code as string,
  log: (e: Record<string, unknown>) => logs.push(e),
  ...over,
});

const META_USER = `meta-${Date.now()}`;
let account: string;
let job: string;
beforeAll(async () => {
  const user = (await q("insert into auth.users (email, email_confirmed_at) values ($1, now()) returning id", [`del-${Date.now()}@t.local`]))[0].id;
  const ws = (await q("insert into public.workspaces (name, slug, created_by) values ('Del', $1, $2) returning id", [`del-${Date.now()}`, user]))[0].id;
  account = (await q("insert into public.social_accounts (workspace_id, platform, external_account_id, display_name, settings) values ($1,'instagram',$2,'@titular', jsonb_build_object('meta_user_id', $3::text)) returning id", [ws, `ig-${Date.now()}`, META_USER]))[0].id;
  await q("insert into public.social_account_tokens (social_account_id, workspace_id, token_type, ciphertext, iv, auth_tag, key_version, meta_user_id) values ($1,$2,'user','c','i','t',1,$3)", [account, ws, META_USER]);
  const media = (await q("insert into public.media_assets (workspace_id, uploaded_by, name, original_filename, storage_path, mime_type, size_bytes, sha256, status) values ($1,$2,'v','v.mp4',$3,'video/mp4',1,$4,'uploading') returning id", [ws, user, `${ws}/${Date.now()}/original.mp4`, createHmac("sha256", "f").update(String(Date.now())).digest("hex")]))[0].id;
  for (const s of ["uploaded", "processing", "ready"]) await q("update public.media_assets set status = $2 where id = $1", [media, s]);
  job = (await q("insert into public.publication_jobs (workspace_id, social_account_id, media_asset_id, local_date, local_time, timezone, scheduled_at, status, next_attempt_at) values ($1,$2,$3, current_date + 2, '10:00', 'America/Sao_Paulo', now() + interval '2 days', 'scheduled', now() + interval '2 days') returning id", [ws, account, media]))[0].id;
});
afterAll(() => db.end());

describe("assinatura (signed_request)", () => {
  it("aceita a assinatura correta e devolve o user_id", async () => {
    expect(await verifySignedRequest(signed({ algorithm: "HMAC-SHA256", user_id: "123", issued_at: 1 }), SECRET)).toBe("123");
  });
  it("recusa segredo errado, algoritmo errado, payload adulterado e lixo", async () => {
    expect(await verifySignedRequest(signed({ algorithm: "HMAC-SHA256", user_id: "123" }, "outro"), SECRET)).toBeNull();
    expect(await verifySignedRequest(signed({ algorithm: "plain", user_id: "123" }), SECRET)).toBeNull();
    const ok = signed({ algorithm: "HMAC-SHA256", user_id: "123" });
    const tampered = ok.split(".")[0] + "." + b64url(Buffer.from(JSON.stringify({ algorithm: "HMAC-SHA256", user_id: "999" })));
    expect(await verifySignedRequest(tampered, SECRET)).toBeNull();
    for (const junk of ["", ".", "abc", "a.b.c", "%%%.%%%", "x".repeat(20_000)]) expect(await verifySignedRequest(junk, SECRET)).toBeNull();
    expect(await verifySignedRequest(signed({ algorithm: "HMAC-SHA256", user_id: "1; drop table x" }), SECRET)).toBeNull();
  });
});

describe("callback de exclusão (Edge Function, banco real)", () => {
  it("solicitação válida: remove credenciais, desconecta a conta, cancela agendamentos e devolve código consultável", async () => {
    const res = await handleDeletionRequest(post(`signed_request=${encodeURIComponent(signed({ algorithm: "HMAC-SHA256", user_id: META_USER }))}`), deps());
    expect(res.status).toBe(200);
    const body = (await res.json()) as { confirmation_code: string };
    expect(body.confirmation_code).toMatch(/^[0-9a-f]{24}$/);
    expect(await q("select 1 from public.social_account_tokens where social_account_id = $1", [account])).toHaveLength(0);
    expect((await q("select status from public.social_accounts where id = $1", [account]))[0].status).toBe("disconnected");
    expect((await q("select status from public.publication_jobs where id = $1", [job]))[0].status).toBe("cancelled");
    const st = await q("select status, accounts_removed from public.data_deletion_status($1)", [body.confirmation_code]);
    expect(st).toEqual([{ status: "completed", accounts_removed: 1 }]);
    // o registro guarda só o hash do id da Meta, nunca o id
    expect((await q("select external_user_id from public.data_deletion_requests where confirmation_code = $1", [body.confirmation_code]))[0].external_user_id).not.toContain(META_USER);
  });
  it("solicitação repetida: responde 200 com novo código, sem erro e sem efeito em dobro", async () => {
    const res = await handleDeletionRequest(post(`signed_request=${encodeURIComponent(signed({ algorithm: "HMAC-SHA256", user_id: META_USER }))}`), deps());
    expect(res.status).toBe(200);
    const { confirmation_code } = (await res.json()) as { confirmation_code: string };
    expect((await q("select accounts_removed from public.data_deletion_status($1)", [confirmation_code]))[0].accounts_removed).toBe(0);
  });
  it("5 solicitações simultâneas para um titular novo: todas 200 e a conta é removida uma única vez", async () => {
    const meta = `meta-conc-${Date.now()}`;
    const ws2 = (await q("select workspace_id from public.social_accounts where id = $1", [account]))[0].workspace_id;
    const acc2 = (await q("insert into public.social_accounts (workspace_id, platform, external_account_id, display_name) values ($1,'instagram',$2,'@c') returning id", [ws2, `igc-${Date.now()}`]))[0].id;
    await q("insert into public.social_account_tokens (social_account_id, workspace_id, token_type, ciphertext, iv, auth_tag, key_version, meta_user_id) values ($1,$2,'user','c','i','t',1,$3)", [acc2, ws2, meta]);
    const body = `signed_request=${encodeURIComponent(signed({ algorithm: "HMAC-SHA256", user_id: meta }))}`;
    const res = await Promise.all(Array.from({ length: 5 }, () => handleDeletionRequest(post(body), deps())));
    expect(res.map((r) => r.status)).toEqual([200, 200, 200, 200, 200]);
    const codes = await Promise.all(res.map(async (r) => ((await r.json()) as { confirmation_code: string }).confirmation_code));
    expect(new Set(codes).size).toBe(5);
    const removed = await q("select sum(accounts_removed)::int as n from public.data_deletion_requests where confirmation_code = any($1)", [codes]);
    expect(removed[0].n).toBe(1);
    expect((await q("select status from public.social_accounts where id = $1", [acc2]))[0].status).toBe("disconnected");
  });
  it("assinatura inválida: 400 e nada é executado", async () => {
    let called = false;
    const res = await handleDeletionRequest(post(`signed_request=${encodeURIComponent(signed({ algorithm: "HMAC-SHA256", user_id: META_USER }, "errado"))}`), deps({ deleteForUser: async () => ((called = true), "x") }));
    expect(res.status).toBe(400);
    expect(called).toBe(false);
  });
  it("sem segredo configurado: 503; método errado: 405; corpo grande: 413; falha no banco: 500", async () => {
    expect((await handleDeletionRequest(post("signed_request=x"), deps({ appSecret: undefined }))).status).toBe(503);
    expect((await handleDeletionRequest(new Request("http://edge.local/x", { method: "GET" }), deps())).status).toBe(405);
    expect((await handleDeletionRequest(post("signed_request=" + "a".repeat(20_000)), deps())).status).toBe(413);
    const fail = await handleDeletionRequest(post(`signed_request=${encodeURIComponent(signed({ algorithm: "HMAC-SHA256", user_id: "42" }))}`), deps({ deleteForUser: async () => { throw new Error("db down"); } }));
    expect(fail.status).toBe(500);
  });
  it("logs nunca contêm o signed_request, o segredo nem o id do usuário", () => {
    const text = JSON.stringify(logs);
    expect(text).not.toContain(SECRET);
    expect(text).not.toContain(META_USER);
    expect(text).not.toContain("signed_request=");
  });
});

describe("contagem de contas afetadas (concorrência determinística)", () => {
  it("duas solicitações simultâneas para o mesmo titular: a conta é contada UMA vez (1 + 0)", async () => {
    const meta = `meta-det-${Date.now()}`;
    const owner = (await q("insert into auth.users (email, email_confirmed_at) values ($1, now()) returning id", [`det-${Date.now()}@t.local`]))[0].id;
    const ws = (await q("insert into public.workspaces (name, slug, created_by) values ('Det', $1, $2) returning id", [`det-${Date.now()}`, owner]))[0].id;
    const acc = (await q("insert into public.social_accounts (workspace_id, platform, external_account_id, display_name) values ($1,'instagram',$2,'@d') returning id", [ws, `igd-${Date.now()}`]))[0].id;
    await q("insert into public.social_account_tokens (social_account_id, workspace_id, token_type, ciphertext, iv, auth_tag, key_version, meta_user_id) values ($1,$2,'user','c','i','t',1,$3)", [acc, ws, meta]);

    const a = new pg.Client({ connectionString: process.env.DATABASE_URL });
    const b = new pg.Client({ connectionString: process.env.DATABASE_URL });
    await a.connect();
    await b.connect();
    try {
      // A executa e mantém a transação aberta (segura o bloqueio das credenciais)
      await a.query("begin");
      const codeA = (await a.query("select public.meta_data_deletion($1) as code", [meta])).rows[0].code as string;
      // B dispara a mesma solicitação: tem de ESPERAR o bloqueio de A
      const bPid = (await b.query("select pg_backend_pid() as pid")).rows[0].pid as number;
      const pendingB = b.query("select public.meta_data_deletion($1) as code", [meta]);
      let waiting = false;
      for (let i = 0; i < 100 && !waiting; i++) {
        waiting = (await q("select wait_event_type = 'Lock' as w from pg_stat_activity where pid = $1", [bPid]))[0]?.w === true;
        if (!waiting) await new Promise((r) => setTimeout(r, 20));
      }
      expect(waiting).toBe(true); // prova de que as duas estão de fato concorrendo
      await a.query("commit");
      const codeB = (await pendingB).rows[0].code as string;

      const counts = await q("select confirmation_code, accounts_removed from public.data_deletion_requests where confirmation_code = any($1)", [[codeA, codeB]]);
      const by = Object.fromEntries(counts.map((r) => [r.confirmation_code, r.accounts_removed]));
      expect(by[codeA]).toBe(1);
      expect(by[codeB]).toBe(0);
      expect((await q("select status from public.social_accounts where id = $1", [acc]))[0].status).toBe("disconnected");
      expect(await q("select 1 from public.social_account_tokens where social_account_id = $1", [acc])).toHaveLength(0);
    } finally {
      await a.end();
      await b.end();
    }
  });
});

