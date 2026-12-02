import { NextResponse, type NextRequest } from "next/server";
import { portalUrl, type PortalIntent } from "@/lib/billing/manage";
import { billingBack, billingRequest, errorCode } from "@/lib/billing/route-helpers";
import { billingConfig, sameOrigin, stripeGateway, supabaseBillingDb } from "@/lib/billing/server";
import { siteUrl } from "@/lib/env";

export const dynamic = "force-dynamic";
const INTENTS: PortalIntent[] = ["manage", "change_plan", "payment_method", "invoices"];

/** Portal da Stripe (owner/admin): trocar plano/periodicidade, cartão, faturas, cancelar. */
export async function POST(request: NextRequest) {
  if (!sameOrigin(request)) return new NextResponse("Origem não permitida.", { status: 403 });
  const form = await request.formData();
  const r = await billingRequest(form);
  if (r instanceof NextResponse) return r;
  const cfg = billingConfig();
  if (!cfg.configured) return billingBack(r.ws.slug, "billing_error=unavailable");
  const intent = INTENTS.find((i) => i === form.get("intent")) ?? "manage";
  try {
    const url = await portalUrl(
      { stripe: stripeGateway(), db: supabaseBillingDb(), livemode: cfg.livemode },
      { workspaceId: r.ws.id, userId: r.userId, intent, returnUrl: siteUrl(`/w/${r.ws.slug}/billing?portal=retorno`) },
    );
    return NextResponse.redirect(url, 303);
  } catch (err) {
    console.error("[billing] portal", { workspace: r.ws.id, code: errorCode(err) });
    return billingBack(r.ws.slug, `billing_error=${errorCode(err) === "not_found" ? "no_subscription" : errorCode(err) === "provider" ? "portal" : errorCode(err)}`);
  }
}
