import { NextResponse } from "next/server";
import { reconcileSubscriptions } from "@/lib/billing/core";
import { billingConfig, reconcileTokenOk, stripeGateway, supabaseBillingDb } from "@/lib/billing/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Reconciliação (agendador): relê na Stripe as assinaturas não sincronizadas há 24 h ou com evento que
 * falhou, e aplica o estado. Protegida por BILLING_RECONCILE_TOKEN (Bearer, ≥ 32 caracteres).
 */
export async function POST(request: Request) {
  if (!reconcileTokenOk(request)) return new NextResponse("Não autorizado.", { status: 401 });
  const cfg = billingConfig();
  if (!cfg.configured) return new NextResponse("Cobrança não configurada.", { status: 503 });
  const out = await reconcileSubscriptions({ stripe: stripeGateway(), db: supabaseBillingDb(), livemode: cfg.livemode }, 50);
  console.info("[billing] reconcile", { checked: out.checked, failed: out.failed });
  return NextResponse.json({ checked: out.checked, failed: out.failed }, { status: out.failed ? 207 : 200 });
}
