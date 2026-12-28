"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";

/**
 * Ações administrativas. A autorização, a exigência de segundo fator recente, a justificativa, a confirmação
 * e o registro ficam TODOS no banco (mig 70): aqui só repassamos os campos e traduzimos o resultado.
 * Nenhuma ação usa a service role; a sessão é a do próprio administrador.
 */
export type ActionResult = { ok: true } | { ok: false; reauth?: boolean; error: string };

function result(error: { code?: string; message?: string } | null): ActionResult {
  if (!error) return { ok: true };
  switch (error.code) {
    case "28000":
      return { ok: false, reauth: true, error: "Confirme o código do aplicativo autenticador para continuar." };
    case "22023":
      return { ok: false, error: /justification/.test(error.message ?? "") ? "Escreva uma justificativa mais completa." : /confirmation/.test(error.message ?? "") ? "Digite a palavra de confirmação exatamente como indicado." : "Dados inválidos." };
    case "23505":
      return { ok: false, error: "Já existe uma pausa ativa para este alvo." };
    case "23514":
      return { ok: false, error: "Valor fora das opções permitidas." };
    case "P0002":
      return { ok: false, error: "Item não encontrado ou já encerrado." };
    default:
      return { ok: false, error: "Ação recusada." };
  }
}
const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const done = (r: ActionResult) => {
  if (r.ok) revalidatePath("/admin", "layout");
  return r;
};

export async function holdCreateAction(_: ActionResult | null, f: FormData): Promise<ActionResult> {
  const scope = str(f, "scope");
  const target = scope === "provider" ? null : str(f, "target") || null;
  const { error } = await (await createClient()).rpc("admin_hold_create", {
    p_scope: scope,
    p_target: target,
    p_provider: scope === "provider" ? str(f, "target") : null,
    p_justification: str(f, "justification"),
    p_confirm: str(f, "confirm"),
  });
  return done(result(error));
}

export async function holdReleaseAction(_: ActionResult | null, f: FormData): Promise<ActionResult> {
  const { error } = await (await createClient()).rpc("admin_hold_release", { p_hold: str(f, "id"), p_justification: str(f, "justification"), p_confirm: str(f, "confirm") });
  return done(result(error));
}

export async function triageAction(_: ActionResult | null, f: FormData): Promise<ActionResult> {
  const { error } = await (await createClient()).rpc("admin_triage_set", {
    p_source: str(f, "source"),
    p_item: str(f, "id"),
    p_status: str(f, "status"),
    p_priority: str(f, "priority"),
    p_note: str(f, "note") || null,
  });
  return done(result(error));
}

export async function alertLevelsAction(_: ActionResult | null, f: FormData): Promise<ActionResult> {
  const levels = ["l1", "l2", "l3"].map((k) => Number(str(f, k)));
  if (levels.some((v) => !Number.isInteger(v))) return { ok: false, error: "Use números inteiros de 1 a 100." };
  const { error } = await (await createClient()).rpc("admin_set_alert_levels", { p_levels: levels, p_justification: str(f, "justification") });
  return done(result(error));
}

export async function fixedCostAddAction(_: ActionResult | null, f: FormData): Promise<ActionResult> {
  const amount = Math.round(Number(str(f, "amount").replace(/\./g, "").replace(",", ".")) * 100);
  if (!Number.isFinite(amount) || amount <= 0) return { ok: false, error: "Informe um valor maior que zero." };
  const { error } = await (await createClient()).rpc("admin_fixed_cost_add", {
    p_vendor: str(f, "vendor"),
    p_description: str(f, "description"),
    p_amount_cents: amount,
    p_currency: str(f, "currency"),
    p_confirmed: str(f, "confirmed") === "1",
    p_source: str(f, "source") || null,
    p_justification: str(f, "justification"),
  });
  return done(result(error));
}

export async function fixedCostEndAction(_: ActionResult | null, f: FormData): Promise<ActionResult> {
  const { error } = await (await createClient()).rpc("admin_fixed_cost_end", { p_id: str(f, "id"), p_justification: str(f, "justification") });
  return done(result(error));
}
