import { NextResponse, type NextRequest } from "next/server";
import { setRenewal } from "@/lib/billing/manage";
import { billingBack, billingRequest, errorCode } from "@/lib/billing/route-helpers";
import { billingConfig, sameOrigin, stripeGateway, supabaseBillingDb } from "@/lib/billing/server";
import { asaasConfig, cancelAsaas } from "@/lib/billing/asaas";
import { asaasDeps } from "@/lib/billing/asaas-server";

export const dynamic = "force-dynamic";

/** Cancelar ao fim do período ou reativar (owner/admin). Nada é cobrado nem apagado por esta ação. */
export async function POST(request: NextRequest) {
  if (!sameOrigin(request)) return new NextResponse("Origem não permitida.", { status: 403 });
  const form = await request.formData();
  const action = form.get("action");
  if (action !== "cancel" && action !== "reactivate") return new NextResponse("Ação inválida.", { status: 400 });
  const r = await billingRequest(form);
  if (r instanceof NextResponse) return r;
  // Asaas (mercado brasileiro): cancelar remove a assinatura no Asaas e mantém o acesso até o fim do período pago.
  // Reativar = nova assinatura que começa no fim do período (escolha da forma de pagamento na própria página).
  if (asaasConfig().configured) {
    try {
      if (action === "cancel") {
        const out = await cancelAsaas(asaasDeps(), { workspaceId: r.ws.id, userId: r.userId });
        if (out === "canceled") return billingBack(r.ws.slug, "billing_notice=canceled");
      } else {
        const ctx = (await asaasDeps().rpc("billing_asaas_manage_context", { p_workspace: r.ws.id, p_user: r.userId })) as { provider: string | null };
        if (ctx.provider === "asaas") return billingBack(r.ws.slug, "billing_notice=choose_payment");
      }
    } catch (err) {
      console.error("[billing] asaas renewal", { workspace: r.ws.id, action, error: String(err).slice(0, 160) });
      return billingBack(r.ws.slug, "billing_error=provider");
    }
  }
  const cfg = billingConfig();
  if (!cfg.configured) return billingBack(r.ws.slug, "billing_error=unavailable");
  try {
    await setRenewal({ stripe: stripeGateway(), db: supabaseBillingDb(), livemode: cfg.livemode }, { workspaceId: r.ws.id, userId: r.userId, cancel: action === "cancel" });
    return billingBack(r.ws.slug, `billing_notice=${action === "cancel" ? "canceled" : "reactivated"}`);
  } catch (err) {
    console.error("[billing] renewal", { workspace: r.ws.id, action, code: errorCode(err) });
    return billingBack(r.ws.slug, `billing_error=${errorCode(err) === "not_found" ? "no_subscription" : errorCode(err)}`);
  }
}
