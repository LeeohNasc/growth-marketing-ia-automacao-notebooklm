import { NextResponse } from "next/server";
import { asaasConfig, asaasWebhookTokenOk, handleAsaasEvent, parseAsaasEvent } from "@/lib/billing/asaas";
import { asaasDeps } from "@/lib/billing/asaas-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Webhook do Asaas. Autenticação: cabeçalho asaas-access-token = ASAAS_WEBHOOK_TOKEN (comparação em tempo constante).
 * Idempotente pelo id do evento. Responde 200 só depois de gravar/processar (o Asaas só considera 200 como entregue
 * e interrompe a fila após 15 falhas seguidas). Falha transitória → 500 para nova tentativa.
 */
export async function POST(request: Request) {
  const cfg = asaasConfig();
  if (!asaasWebhookTokenOk(request.headers.get("asaas-access-token"), cfg.webhookToken)) {
    return new NextResponse("Não autorizado.", { status: 401 });
  }
  if (!cfg.configured) return new NextResponse("Cobrança não configurada.", { status: 503 });
  const raw = await request.text();
  if (raw.length > 200_000) return new NextResponse("Corpo grande demais.", { status: 413 });
  const event = parseAsaasEvent(raw);
  if (!event) return NextResponse.json({ received: true, ignored: "invalid" }, { status: 200 });
  try {
    const outcome = await handleAsaasEvent(asaasDeps(), event);
    if (outcome === "busy") return new NextResponse("Em processamento.", { status: 409 });
    return NextResponse.json({ received: true, outcome }, { status: 200 });
  } catch (err) {
    console.error("[billing] asaas webhook", { event: event.event, error: String(err).slice(0, 200) });
    return new NextResponse("Falha ao processar.", { status: 500 });
  }
}
