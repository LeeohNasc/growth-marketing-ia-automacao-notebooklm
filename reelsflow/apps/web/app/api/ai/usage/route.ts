import { NextResponse, type NextRequest } from "next/server";
import { aiConfig } from "@/lib/ai/server";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** GET ?workspace=<uuid> → uso de IA do usuário (hoje) e do workspace (mês), para o indicador da interface. */
export async function GET(request: NextRequest) {
  const ws = request.nextUrl.searchParams.get("workspace") ?? "";
  if (!UUID.test(ws)) return NextResponse.json({ ok: false }, { status: 400 });
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ ok: false }, { status: 401 });
  const { data, error } = await supabase.rpc("ai_usage_summary", { p_workspace: ws });
  if (error) return NextResponse.json({ ok: false }, { status: 500 });
  return NextResponse.json({ ...(data as object), configured: aiConfig().configured }, { headers: { "cache-control": "no-store" } });
}
