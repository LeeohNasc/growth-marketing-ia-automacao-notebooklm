import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { createUser, createWorkspaceAs, pool, uniqueEmail } from "./helpers";

// Roteiros de homologação do Pro V3 (30 GB/mês, versão fixada num workspace de teste) e o de 150 GB condicionado.
// Rodam numa transação desfeita no fim: o banco de testes não muda.
afterAll(async () => {
  await pool.end();
});
const script = (f: string) => readFileSync(join(__dirname, "../../../scripts/billing", f), "utf8").replace(/^\s*(begin|commit);\s*$/gm, "");
const GB = 1024 ** 3;

describe("Pro V3 na homologação", () => {
  it("30 GB: fixa o rascunho só no workspace de teste, não ativa nem aposenta versões; reversão restaura", async () => {
    const owner = await createUser({ email: uniqueEmail("pv3") });
    const ws = await createWorkspaceAs(owner, "PV3 teste");
    const other = await createWorkspaceAs(owner, "PV3 outro");
    const c = await pool.connect();
    try {
      await c.query("begin");
      const before = (await c.query("select status, limits from billing_plan_versions where plan='pro' order by version")).rows;
      expect(before.find((_, i) => i === 2)?.status).toBe("draft");
      await c.query(`select set_config('zellon.ws_slug', $1, true)`, [ws.slug]);
      await c.query(script("pro_v3_homolog_30gb.sql"));
      const lim = async (id: string) => (await c.query("select app.workspace_limits($1) l", [id])).rows[0].l;
      expect(Number((await lim(ws.id)).egress_bytes_month)).toBe(30 * GB);
      expect((await lim(other.id)).egress_bytes_month).toBeUndefined(); // outro workspace inalterado
      const after = (await c.query("select status from billing_plan_versions where plan='pro' order by version")).rows.map((r) => r.status);
      expect(after).toEqual(before.map((r) => r.status)); // nenhuma versão ativada/aposentada
      // 150 GB recusado sem os portões (R2 validado + margem)
      await c.query("savepoint s");
      await expect(c.query(script("pro_v3_egress_150gb.sql"))).rejects.toThrow(/portão/);
      await c.query("rollback to savepoint s");
      await c.query(script("pro_v3_homolog_30gb_rollback.sql"));
      expect((await lim(ws.id)).egress_bytes_month).toBeUndefined();
      const v3 = (await c.query("select limits from billing_plan_versions where plan='pro' and version=3")).rows[0].limits;
      expect(v3).toEqual(before[2]!.limits);
    } finally {
      await c.query("rollback");
      c.release();
    }
  });

  it("recusa workspace com assinatura paga", async () => {
    const owner = await createUser({ email: uniqueEmail("pv3b") });
    const ws = await createWorkspaceAs(owner, "PV3 pago");
    const c = await pool.connect();
    try {
      await c.query("begin");
      await c.query("alter table subscriptions disable trigger user");
      await c.query("update subscriptions set stripe_subscription_id = 'sub_x' || md5(random()::text) where workspace_id = $1", [ws.id]);
      await c.query("alter table subscriptions enable trigger user");
      await c.query(`select set_config('zellon.ws_slug', $1, true)`, [ws.slug]);
      await expect(c.query(script("pro_v3_homolog_30gb.sql"))).rejects.toThrow(/assinatura paga/);
    } finally {
      await c.query("rollback");
      c.release();
    }
  });
});
