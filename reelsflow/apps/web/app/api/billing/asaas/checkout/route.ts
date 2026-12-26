import { NextResponse, type NextRequest } from "next/server";
import { AsaasBillingError, asaasConfig, startAsaasCheckout, validCpfCnpj, type AsaasBillingType } from "@/lib/billing/asaas";
import { asaasDeps } from "@/lib/billing/asaas-server";
import { isInterval, isPlanCode } from "@/lib/billing/core";
import { sameOrigin } from "@/lib/billing/server";
import { siteUrl } from "@/lib/env";
import { createClient } from "@/lib/supabase/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const hits = new Map<string, number[]>();
function rateLimited(userId: string): boolean {
  const now = Date.now();
  const recent = (hits.get(userId) ?? []).filter((t) => now - t < 60_000);
  recent.push(now);
  hits.set(userId, recent);
  if (hits.size > 5000) hits.clear();
  return recent.length > 10;
}
const TYPES: AsaasBillingType[] = ["PIX", "BOLETO", "CREDIT_CARD"];
const CODES: Record<string, string> = { "42501": "forbidden", "55P03": "in_progress", "22023": "plan_unavailable" };

/**
 * POST (formulário): {workspace, plan, interval, billing_type, name, cpf_cnpj}. Sessão e permissão no servidor; valor do
 * catálogo no banco. Redireciona para a página de pagamento do Asaas (Pix, boleto ou cartão). O plano só é liberado
 * pelo webhook depois da confirmação, relida na API.
 */
export async function POST(request: NextRequest) {
  if (!sameOrigin(request)) return new NextResponse("Origem não permitida.", { status: 403 });
  const form = await request.formData();
  const workspaceId = String(form.get("workspace") ?? "");
  const plan = form.get("plan");
  const interval = form.get("interval") ?? "month";
  const billingType = String(form.get("billing_type") ?? "") as AsaasBillingType;
  const name = String(form.get("name") ?? "").slice(0, 120);
  const doc = String(form.get("cpf_cnpj") ?? "").slice(0, 24);
  const back = (path: string) => NextResponse.redirect(siteUrl(path), 303);

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return back("/login");
  const { data: ws } = /^[0-9a-f-]{36}$/i.test(workspaceId)
    ? await supabase.from("workspaces").select("id, slug").eq("id", workspaceId).maybeSingle()
    : { data: null };
  if (!ws) return new NextResponse("Não encontrado.", { status: 404 });
  const page = `/w/${ws.slug}/billing`;
  if (!isPlanCode(plan) || !isInterval(interval) || !TYPES.includes(billingType)) return back(`${page}?billing_error=plan_unavailable`);
  if (doc && !validCpfCnpj(doc)) return back(`${page}?billing_error=invalid_document`);
  if (rateLimited(user.id)) return back(`${page}?billing_error=rate_limited`);
  if (!asaasConfig().configured) return back(`${page}?billing_error=unavailable`);

  try {
    const out = await startAsaasCheckout(asaasDeps(), { userId: user.id, workspaceId: ws.id, plan, interval, billingType, name, cpfCnpj: doc, email: user.email ?? null });
    if (out.kind === "manage") return back(`${page}?billing_notice=manage`);
    return NextResponse.redirect(out.url, 303);
  } catch (err) {
    const code = err instanceof AsaasBillingError ? err.code : CODES[(err as { code?: string }).code ?? ""] ?? "provider";
    console.error("[billing] asaas checkout", { workspace: ws.id, plan, code });
    return back(`${page}?billing_error=${code}`);
  }
}
