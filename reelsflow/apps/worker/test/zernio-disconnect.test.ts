import { randomBytes } from "node:crypto";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { processZernioDisconnects, ZERNIO_DISCONNECT_MAX_ATTEMPTS } from "../src/publishing/zernio-disconnect";
import { makeDb } from "./db";

/**
 * Desconexão na Zernio de contas removidas — banco real (migrations), conector Zernio SIMULADO e dados
 * fictícios. Nenhuma chamada à Zernio real e nenhuma conta real.
 */
const db = makeDb(4);
const q = async (sql: string, p: unknown[] = []) => (await db.query(sql, p)).rows;
const hex24 = () => randomBytes(12).toString("hex");
const log = { info() {}, warn() {}, error() {}, debug() {} } as never;
afterAll(() => db.end());

class FakeZernio {
  calls: string[] = [];
  failures: Array<{ status: number }> = [];
  during?: (id: string) => Promise<void>;
  async disconnectAccount(id: string) {
    this.calls.push(id);
    if (this.during) await this.during(id);
    const f = this.failures.shift();
    if (f) throw Object.assign(new Error(`HTTP ${f.status}`), { status: f.status });
  }
}

async function user() {
  return (await q("insert into auth.users (email, email_confirmed_at) values ($1, now()) returning id", [`zd-${hex24()}@t.local`]))[0].id as string;
}
async function workspace() {
  const owner = await user();
  const ws = (await q("insert into public.workspaces (name, slug, created_by) values ('ZD', $1, $2) returning id", [`zd-${hex24()}`, owner]))[0].id as string;
  await q("insert into public.workspace_members (workspace_id, user_id, role) values ($1, $2, 'owner')", [ws, owner]);
  return { ws, owner };
}
async function account(ws: string, opts: { ext?: string; settings?: Record<string, unknown> } = {}) {
  const ext = opts.ext ?? hex24();
  const id = (await q(
    "insert into public.social_accounts (workspace_id, platform, provider, provider_profile_id, external_account_id, display_name, settings) values ($1,'instagram','zernio',$2,$3,'@zd',$4::jsonb) returning id",
    [ws, hex24(), ext, JSON.stringify(opts.settings ?? {})],
  ))[0].id as string;
  return { id, ext };
}
const remove = (id: string) => q("delete from public.social_accounts where id = $1", [id]);
const queue = (ext: string) =>
  q("select reason, status, attempts, protected, source_social_account::text as src from public.zernio_disconnect_queue where external_account_id = $1 order by id", [ext]);
/** Antecipa a espera inicial de 10 min (o teste não espera o relógio). */
const makeDue = (ext: string) => q("update public.zernio_disconnect_queue set next_attempt_at = now() where external_account_id = $1 and status = 'pending'", [ext]);
const run = (z: FakeZernio, enabled = true) => processZernioDisconnects(db, { zernio: z, log, enabled });

// isola cada teste: só os pedidos criados nele ficam abertos
beforeEach(async () => {
  await q("update public.zernio_disconnect_queue set status = 'cancelled', finished_at = now() where status in ('pending', 'in_progress')");
});

describe("fila de desconexão (gatilhos)", () => {
  it("remover a conta guarda os identificadores e enfileira 'account_removed' com espera de 10 min", async () => {
    const { ws } = await workspace();
    const a = await account(ws);
    await remove(a.id);
    expect(await queue(a.ext)).toEqual([{ reason: "account_removed", status: "pending", attempts: 0, protected: false, src: a.id }]);
    const wait = await q("select next_attempt_at > now() + interval '9 minutes' as later from public.zernio_disconnect_queue where external_account_id = $1", [a.ext]);
    expect(wait).toEqual([{ later: true }]);
  });

  it("desconectar enfileira 'account_disconnected'; excluir depois não duplica", async () => {
    const { ws } = await workspace();
    const a = await account(ws);
    await q("update public.social_accounts set status = 'disconnected' where id = $1", [a.id]);
    await remove(a.id);
    expect((await queue(a.ext)).map((r) => r.reason)).toEqual(["account_disconnected"]);
  });

  it("excluir o workspace (cascata) enfileira 'workspace_deleted' com os identificadores preservados", async () => {
    const { ws } = await workspace();
    const a = await account(ws);
    await q("delete from public.workspaces where id = $1", [ws]);
    expect(await q("select 1 from public.social_accounts where id = $1", [a.id])).toHaveLength(0);
    expect(await queue(a.ext)).toMatchObject([{ reason: "workspace_deleted", status: "pending", src: a.id }]);
  });

  it("excluir o usuário (membro único → workspace removido) também enfileira", async () => {
    const { ws, owner } = await workspace();
    const a = await account(ws);
    await q("delete from auth.users where id = $1", [owner]);
    expect(await q("select 1 from public.workspaces where id = $1", [ws])).toHaveLength(0);
    expect(await queue(a.ext)).toMatchObject([{ reason: "workspace_deleted", status: "pending" }]);
  });

  it("reconectar durante a espera cancela o pedido — nenhuma chamada", async () => {
    const { ws } = await workspace();
    const a = await account(ws);
    await remove(a.id);
    await account((await workspace()).ws, { ext: a.ext });
    expect((await queue(a.ext)).map((r) => r.status)).toEqual(["cancelled"]);
    const z = new FakeZernio();
    await run(z);
    expect(z.calls).toEqual([]);
  });

  it("idempotência: no máximo um pedido aberto por conta Zernio", async () => {
    const { ws } = await workspace();
    const a = await account(ws);
    await q("update public.social_accounts set status = 'disconnected' where id = $1", [a.id]);
    const b = await account((await workspace()).ws, { ext: a.ext }); // reconexão (cancela) …
    await remove(b.id); // … e nova remoção
    expect((await queue(a.ext)).filter((r) => r.status === "pending")).toHaveLength(1);
  });

  it("usuários comuns não leem nem escrevem a fila", async () => {
    const c = await q("select has_table_privilege('authenticated', 'public.zernio_disconnect_queue', 'select') as s, has_table_privilege('anon', 'public.zernio_disconnect_queue', 'insert') as i");
    expect(c[0]).toEqual({ s: false, i: false });
  });
});

describe("processamento pelo worker (Zernio simulada)", () => {
  it("desligado (padrão de implantação): não chama a Zernio e mantém o pedido pendente", async () => {
    const { ws } = await workspace();
    const a = await account(ws);
    await remove(a.id);
    await makeDue(a.ext);
    const z = new FakeZernio();
    await run(z, false);
    expect(z.calls).toEqual([]);
    expect((await queue(a.ext))[0].status).toBe("pending");
  });

  it("antes da espera de 10 min nada é chamado; depois, DELETE uma única vez e conclui", async () => {
    const { ws } = await workspace();
    const a = await account(ws);
    await remove(a.id);
    const z = new FakeZernio();
    await run(z);
    expect(z.calls).toEqual([]);
    await makeDue(a.ext);
    const r = await run(z);
    expect(z.calls).toEqual([a.ext]);
    expect(r.done).toBe(1);
    expect((await queue(a.ext))[0].status).toBe("done");
    await run(z);
    expect(z.calls).toEqual([a.ext]); // não repete
  });

  it("conta compartilhada (outra linha ativa usa a mesma conta) → não desconecta", async () => {
    const { ws } = await workspace();
    const a = await account(ws);
    await remove(a.id);
    // a conta reaparece ativa sem passar pelo cancelamento (corrida antes da reivindicação)
    await q("alter table public.social_accounts disable trigger social_accounts_zernio_reconnect");
    try {
      await account((await workspace()).ws, { ext: a.ext });
    } finally {
      await q("alter table public.social_accounts enable trigger social_accounts_zernio_reconnect");
    }
    await makeDue(a.ext);
    const z = new FakeZernio();
    await run(z);
    expect(z.calls).toEqual([]);
    expect((await queue(a.ext))[0].status).toBe("skipped_shared");
  });

  it("conta protegida (settings.zernio_keep_on_remove) → preservada, sem chamada", async () => {
    const { ws } = await workspace();
    const a = await account(ws, { settings: { zernio_keep_on_remove: true } });
    await remove(a.id);
    await makeDue(a.ext);
    const z = new FakeZernio();
    await run(z);
    expect(z.calls).toEqual([]);
    expect(await queue(a.ext)).toMatchObject([{ status: "skipped_protected", protected: true }]);
  });

  it("CONCORRÊNCIA: reconexão enquanto a desconexão está em andamento → 'done_reconnected' + alerta", async () => {
    const { ws } = await workspace();
    const a = await account(ws);
    await remove(a.id);
    await makeDue(a.ext);
    const z = new FakeZernio();
    // durante a chamada à Zernio, o cliente reconecta a mesma conta em outro workspace
    z.during = async () => {
      await account((await workspace()).ws, { ext: a.ext });
    };
    const r = await run(z);
    expect(z.calls).toEqual([a.ext]); // a chamada já tinha saído
    expect(r.raced).toBe(1);
    const row = await q("select id::text, status, reconnected_at is not null as rec from public.zernio_disconnect_queue where external_account_id = $1 and status <> 'cancelled'", [a.ext]);
    expect(row[0]).toMatchObject({ status: "done_reconnected", rec: true });
    const alert = await q("select kind, severity from public.ops_alerts where dedupe_key = $1", [`zernio_disconnect_race:${row[0].id}`]);
    expect(alert).toEqual([{ kind: "zernio_disconnect_race", severity: "warning" }]);
    // a conta reconectada continua ativa no ReelsFlow; a sincronização de saúde a marcará se a Zernio a perdeu
    expect(await q("select status from public.social_accounts where external_account_id = $1", [a.ext])).toEqual([{ status: "active" }]);
  });

  it("CONCORRÊNCIA: reconexão durante uma chamada que FALHA → próxima rodada não desconecta (skipped_shared)", async () => {
    const { ws } = await workspace();
    const a = await account(ws);
    await remove(a.id);
    await makeDue(a.ext);
    const z = new FakeZernio();
    z.failures.push({ status: 503 });
    z.during = async () => {
      await account((await workspace()).ws, { ext: a.ext });
    };
    await run(z);
    z.during = undefined;
    await q("update public.zernio_disconnect_queue set next_attempt_at = now() where external_account_id = $1 and status = 'pending'", [a.ext]);
    await run(z);
    expect(z.calls).toHaveLength(1);
    expect((await queue(a.ext)).map((x) => x.status)).toEqual(["skipped_shared"]);
  });

  it("reivindicação vencida (worker caiu no meio) volta à fila; repetir com 404 conclui", async () => {
    const { ws } = await workspace();
    const a = await account(ws);
    await remove(a.id);
    await q("update public.zernio_disconnect_queue set status = 'in_progress', claimed_until = now() - interval '1 minute', next_attempt_at = now() where external_account_id = $1 and status = 'pending'", [a.ext]);
    const z = new FakeZernio();
    z.failures.push({ status: 404 });
    await run(z);
    expect(z.calls).toEqual([a.ext]);
    expect((await queue(a.ext))[0].status).toBe("done");
  });

  it("falha temporária: nova tentativa com espera; ao esgotar → 'failed' + alerta operacional", async () => {
    const { ws } = await workspace();
    const a = await account(ws);
    await remove(a.id);
    await makeDue(a.ext);
    const z = new FakeZernio();
    z.failures.push({ status: 503 });
    await run(z);
    const after1 = await q("select status, attempts, next_attempt_at > now() as later from public.zernio_disconnect_queue where external_account_id = $1", [a.ext]);
    expect(after1).toEqual([{ status: "pending", attempts: 1, later: true }]);
    for (let i = 1; i < ZERNIO_DISCONNECT_MAX_ATTEMPTS; i++) {
      z.failures.push({ status: 500 });
      await makeDue(a.ext);
      await run(z);
    }
    const final = await q("select id::text, status, attempts from public.zernio_disconnect_queue where external_account_id = $1", [a.ext]);
    expect(final[0]).toMatchObject({ status: "failed", attempts: ZERNIO_DISCONNECT_MAX_ATTEMPTS });
    expect(z.calls).toHaveLength(ZERNIO_DISCONNECT_MAX_ATTEMPTS);
    const alert = await q("select kind, resolved_at from public.ops_alerts where dedupe_key = $1", [`zernio_disconnect_failed:${final[0].id}`]);
    expect(alert).toEqual([{ kind: "zernio_disconnect_failed", resolved_at: null }]);
  });

  it("ciclos simultâneos não desconectam a mesma conta duas vezes", async () => {
    const accs = [];
    for (let i = 0; i < 3; i++) accs.push(await account((await workspace()).ws)); // 1 por workspace (limite do plano)
    for (const a of accs) {
      await remove(a.id);
      await makeDue(a.ext);
    }
    const z = new FakeZernio();
    await Promise.all([1, 2, 3, 4].map(() => run(z)));
    expect([...z.calls].sort()).toEqual(accs.map((a) => a.ext).sort());
  });
});

describe("migration: contas Zernio existentes ficam protegidas", () => {
  it("a regra de proteção da migration marca contas sem a chave e respeita decisões explícitas", async () => {
    const { ws } = await workspace();
    const keep = await account(ws, { settings: { zernio_keep_on_remove: false } });
    const ws2 = (await workspace()).ws;
    const plain = await account(ws2);
    // mesma instrução da migration, restrita às contas deste teste
    await q(
      `update public.social_accounts set settings = coalesce(settings, '{}'::jsonb) || jsonb_build_object('zernio_keep_on_remove', true)
        where provider = 'zernio' and not (coalesce(settings, '{}'::jsonb) ? 'zernio_keep_on_remove') and id = any($1::uuid[])`,
      [[keep.id, plain.id]],
    );
    const rows = await q("select id::text, settings->>'zernio_keep_on_remove' as k from public.social_accounts where id = any($1::uuid[]) order by id", [[keep.id, plain.id]]);
    expect(Object.fromEntries(rows.map((r) => [r.id, r.k]))).toEqual({ [keep.id]: "false", [plain.id]: "true" });
  });
});
