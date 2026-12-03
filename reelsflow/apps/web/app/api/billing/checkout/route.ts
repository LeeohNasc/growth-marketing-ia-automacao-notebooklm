import { NextResponse, type NextRequest } from "next/server";
import { BillingError, isInterval, isPlanCode, startCheckout } from "@/lib/billing/core";
import { billingConfig, sameOrigin, stripeGateway, supabaseBillingDb } from "@/lib/billing/server";
import { siteUrl } from "@/lib/env";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

// Limite simples por instância: 10 tentativas/min por usuário (o banco já impede checkouts duplicados).
const hits = new Map<string, number[]>();
function rateLimited(userId: string): boolean {
  const now = Date.now();
  const recent = (hits.get(userId) ?? []).filter((t) => now - t < 60_000);
  recent.push(now);
  hits.set(userId, recent);
  if (hits.size > 5000) hits.clear();
  return recent.length > 10;
}

/**
 * POST (formulário): {workspace, plan, interval}. Sessão e permissão conferidas no SERVIDOR; o preço
 * vem do catálogo no banco. Redireciona ao Stripe Checkout hospedado (ou de volta com o erro).
 */
export async function POST(request: NextRequest) {
  if (!sameOrigin(request)) return new NextResponse("Origem não permitida.", { status: 403 });
  const form = await request.formData();
  const workspaceId = String(form.get("workspace") ?? "");
  const plan = form.get("plan");
  const interval = form.get("interval") ?? "month";
  const back = (path: string) => NextResponse.redirect(siteUrl(path), 303);

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return back("/login");

  // O usuário precisa enxergar o workspace (RLS); a permissão de cobrança é conferida no banco.
  const { data: ws } = /^[0-9a-f-]{36}$/i.test(workspaceId)
    ? await supabase.from("workspaces").select("id, slug").eq("id", workspaceId).maybeSingle()
    : { data: null };
  if (!ws) return new NextResponse("Não encontrado.", { status: 404 });
  const page = `/w/${ws.slug}/billing`;
  if (!isPlanCode(plan) || !isInterval(interval)) return back(`${page}?billing_error=plan_unavailable`);
  if (rateLimited(user.id)) return back(`${page}?billing_error=rate_limited`);

  const cfg = billingConfig();
  if (!cfg.configured) return back(`${page}?billing_error=unavailable`);

  try {
    const out = await startCheckout(
      { stripe: stripeGateway(), db: supabaseBillingDb(), livemode: cfg.livemode },
      { userId: user.id, workspaceId: ws.id, slug: ws.slug, plan, interval, siteUrl: siteUrl("/") },
    );
    if (out.kind === "manage") return back(`${page}?billing_notice=manage`);
    return NextResponse.redirect(out.url, 303);
  } catch (err) {
    const code = err instanceof BillingError ? err.code : "provider";
    console.error("[billing] checkout", { workspace: ws.id, plan, code });
    return back(`${page}?billing_error=${code}`);
  }
}
