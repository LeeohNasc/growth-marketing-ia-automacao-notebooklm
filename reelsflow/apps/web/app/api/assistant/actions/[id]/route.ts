import { NextResponse, type NextRequest } from "next/server";
import { ASSISTANT_ACTION_KINDS, type AssistantActionKind } from "@reelsflow/domain";
import type { Json } from "@/lib/database.types";
import { loadAssistantCtx } from "@/lib/assistant/context";
import { executeAction, type ActionOutcome } from "@/lib/assistant/execute";
import { sameOrigin } from "@/lib/billing/server";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HEX = /^[0-9a-f]{64}$/;

const REASON: Record<string, [number, string]> = {
  not_found: [404, "Proposta não encontrada (ou é de outra pessoa)."],
  mismatch: [409, "A proposta não confere com o que foi mostrado. Peça de novo ao assistente."],
  expired: [410, "A proposta expirou. Peça de novo ao assistente."],
  cancelled: [409, "Esta proposta foi cancelada."],
  in_progress: [409, "Esta ação já está sendo executada."],
  forbidden: [403, "Seu papel neste workspace não permite essa ação."],
  confirmation_required: [400, "Para esta ação, digite CONFIRMAR."],
};

const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "cache-control": "no-store" } });

/**
 * POST {op:"confirm", hash, confirmText?} | {op:"cancel"}
 * A autorização NÃO vem do modelo: é esta chamada, feita pelo clique da pessoa, que o banco vincula à proposta exata
 * (id + hash dos parâmetros), ao mesmo usuário e workspace, ao papel atual e, no nível C, à frase digitada.
 * Repetir a confirmação devolve o resultado já gravado (idempotente); duas confirmações simultâneas executam uma vez.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!sameOrigin(request)) return json({ ok: false, message: "Origem não permitida." }, 403);
  const { id } = await params;
  if (!UUID.test(id)) return json({ ok: false, message: "Pedido inválido." }, 400);
  const raw = await request.text();
  if (raw.length > 2048) return json({ ok: false, message: "Pedido inválido." }, 413);
  let body: { op?: unknown; hash?: unknown; confirmText?: unknown };
  try {
    body = JSON.parse(raw);
  } catch {
    return json({ ok: false, message: "Pedido inválido." }, 400);
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return json({ ok: false, message: "Entre novamente." }, 401);

  if (body.op === "cancel") {
    const { data, error } = await supabase.rpc("ai_action_cancel", { p_id: id });
    if (error) return json({ ok: false, message: "Não foi possível cancelar." }, 500);
    return json({ ok: data === "cancelled", status: data });
  }
  if (body.op !== "confirm" || typeof body.hash !== "string" || !HEX.test(body.hash)) return json({ ok: false, message: "Pedido inválido." }, 400);
  const confirmText = typeof body.confirmText === "string" ? body.confirmText.slice(0, 20).trim() : null;

  const { data: claimed, error: claimErr } = await supabase.rpc("ai_action_claim", { p_id: id, p_hash: body.hash, p_confirm: confirmText });
  if (claimErr) {
    console.error("[assistant] claim", { code: claimErr.code });
    return json({ ok: false, message: "Não foi possível confirmar agora." }, 500);
  }
  const c = claimed as {
    ok: boolean;
    reason?: string;
    replay?: boolean;
    status?: string;
    result?: ActionOutcome | null;
    workspace_id?: string;
    kind?: string;
    params?: Record<string, unknown>;
  };
  if (!c.ok) {
    const [status, message] = REASON[c.reason ?? ""] ?? [400, "Ação não permitida."];
    return json({ ok: false, reason: c.reason, message }, status);
  }
  if (c.replay) return json({ ok: c.status === "done", replay: true, result: c.result });

  // A partir daqui a proposta está "executing" e é desta requisição: sempre fecha (done/failed), mesmo com erro.
  let outcome: ActionOutcome;
  try {
    const ctx = await loadAssistantCtx(supabase, user.id, c.workspace_id!);
    if (!ctx) outcome = { ok: false, verified: false, message: "Você não tem mais acesso a este workspace." };
    else if (!(ASSISTANT_ACTION_KINDS as readonly string[]).includes(c.kind!)) outcome = { ok: false, verified: false, message: "Ação desconhecida." };
    else outcome = await executeAction(ctx, c.kind as AssistantActionKind, c.params ?? {});
  } catch (e) {
    console.error("[assistant] execução", { kind: c.kind, name: (e as Error)?.name });
    outcome = { ok: false, verified: false, message: "A execução falhou. Confira o estado na tela antes de tentar de novo." };
  }
  const { error: finErr } = await supabase.rpc("ai_action_finish", { p_id: id, p_ok: outcome.ok, p_result: outcome as unknown as Json });
  if (finErr) console.error("[assistant] finish", { code: finErr.code });
  return json({ ok: outcome.ok, replay: false, result: outcome });
}
