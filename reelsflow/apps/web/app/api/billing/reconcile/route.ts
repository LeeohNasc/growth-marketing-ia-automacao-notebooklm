import { NextResponse } from "next/server";
import { reconcileSubscriptions } from "@/lib/billing/core";
import { billingConfig, reconcileTokenOk, stripeGateway, supabaseBillingDb } from "@/lib/billing/server";
import { asaasConfig, reconcileAsaas } from "@/lib/billing/asaas";
import { asaasDeps } from "@/lib/billing/asaas-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Reconciliação (agendador): relê na Stripe as assinaturas não sincronizadas há 24 h ou com evento que
 * falhou, e aplica o estado. Protegida por BILLING_RECONCILE_TOKEN ou CRON_SECRET (Bearer, ≥ 32 caracteres).
 * GET = execução diária do agendador da Vercel (vercel.json); POST = execução manual. Mesma lógica, idempotente.
 */
export async function GET(request: Request) {
  return POST(request);
}

export async function POST(request: Request) {
  if (!reconcileTokenOk(request)) return new NextResponse("Não autorizado.", { status: 401 });
  const cfg = billingConfig();
  const asaas = asaasConfig();
  if (!cfg.configured && !asaas.configured) return new NextResponse("Cobrança não configurada.", { status: 503 });
  // Stripe: assinantes antigos (e futura expansão internacional). Asaas: mercado brasileiro, inclui rebaixar no fim do período.
  const s = cfg.configured ? await reconcileSubscriptions({ stripe: stripeGateway(), db: supabaseBillingDb(), livemode: cfg.livemode }, 50) : { checked: 0, failed: 0 };
  // Checkouts abandonados (D1): ASAAS_ABANDON_CANCEL=1 remove no Asaas; "0" desliga; ausente = só simula (dry_run).
  const abandon = process.env.ASAAS_ABANDON_CANCEL === "1" ? "cancel" : process.env.ASAAS_ABANDON_CANCEL === "0" ? "off" : "dry_run";
  const a = asaas.configured ? await reconcileAsaas(asaasDeps(), 50, { abandon }) : { checked: 0, failed: 0 };
  const out = { checked: s.checked + a.checked, failed: s.failed + a.failed, stripe: s, asaas: a };
  console.info("[billing] reconcile", out);
  return NextResponse.json(out, { status: out.failed ? 207 : 200 });
}
