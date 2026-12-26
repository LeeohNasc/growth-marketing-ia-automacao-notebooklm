import { NextResponse, type NextRequest } from "next/server";
import { AI_FEATURES, type AiFeature } from "@reelsflow/domain";
import { runAi } from "@/lib/ai/server";
import { sameOrigin } from "@/lib/billing/server";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
// Calendário de 30 dias pode levar até ~55 s no modelo maior.
export const maxDuration = 60;

const MAX_BODY = 16 * 1024;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const STATUS: Record<string, number> = {
  not_configured: 503, invalid_input: 400, forbidden: 403, disabled: 403, rate_limited: 429, busy: 429,
  user_daily_limit: 429, workspace_daily_limit: 429, workspace_monthly_limit: 429, global_limit: 429, global_monthly_limit: 429, budget_exhausted: 429,
  timeout: 504, provider_busy: 503, provider_error: 502, invalid_output: 502, plan_limit: 402,
};

/**
 * POST {workspace, feature, input, regenerate?} → {ok, output, usage} | {ok:false, code, message}.
 * Sessão no servidor, mesma origem, corpo pequeno; permissão, cotas e orçamento no banco (ai_begin).
 * A resposta é só uma sugestão: nada é publicado, agendado ou salvo por esta rota.
 */
export async function POST(request: NextRequest) {
  if (!sameOrigin(request)) return NextResponse.json({ ok: false, code: "forbidden", message: "Origem não permitida." }, { status: 403 });
  const len = Number(request.headers.get("content-length") ?? "0");
  if (len > MAX_BODY) return NextResponse.json({ ok: false, code: "invalid_input", message: "Pedido grande demais." }, { status: 413 });
  const raw = await request.text();
  if (raw.length > MAX_BODY) return NextResponse.json({ ok: false, code: "invalid_input", message: "Pedido grande demais." }, { status: 413 });
  let body: { workspace?: unknown; feature?: unknown; input?: unknown; regenerate?: unknown };
  try {
    body = JSON.parse(raw);
  } catch {
    return NextResponse.json({ ok: false, code: "invalid_input", message: "Pedido inválido." }, { status: 400 });
  }
  const workspaceId = typeof body.workspace === "string" && UUID.test(body.workspace) ? body.workspace : null;
  const feature = (AI_FEATURES as readonly string[]).includes(String(body.feature)) ? (body.feature as AiFeature) : null;
  if (!workspaceId || !feature) return NextResponse.json({ ok: false, code: "invalid_input", message: "Pedido inválido." }, { status: 400 });

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ ok: false, code: "forbidden", message: "Entre novamente para usar a IA." }, { status: 401 });

  try {
    const result = await runAi(supabase, { userId: user.id, workspaceId, feature, input: body.input, regenerate: body.regenerate === true });
    if (result.ok) return NextResponse.json(result, { headers: { "cache-control": "no-store" } });
    const headers: Record<string, string> = { "cache-control": "no-store" };
    if (result.retryAfter) headers["retry-after"] = String(result.retryAfter);
    return NextResponse.json(result, { status: STATUS[result.code] ?? 400, headers });
  } catch (err) {
    console.error("[ai] rota", { feature, name: (err as Error)?.name });
    return NextResponse.json({ ok: false, code: "provider_error", message: "Não foi possível usar a IA agora. Tente de novo." }, { status: 500 });
  }
}
