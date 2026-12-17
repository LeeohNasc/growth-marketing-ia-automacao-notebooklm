import { after, NextResponse, type NextRequest } from "next/server";
import { classifyImportUrl } from "@reelsflow/domain";
import { sameOrigin } from "@/lib/billing/server";
import { drive } from "@/lib/import/drive";
import { abortRun } from "@/lib/providers/apify";
import { availability, cancelProviderImport, RUN_TIMEOUT_SECS, startProviderImport, syncRun } from "@/lib/providers/youtube-import";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * Importação do YouTube por provedor externo autorizado (Apify, conta do SaaS). POST JSON {workspace, action, ...}:
 *  - status  → { available, reason } (nenhum dado de configuração é exposto)
 *  - start   {url} → pedido idempotente por vídeo; execução assíncrona no provedor
 *  - poll    {id}  → estado; consulta o provedor se o webhook não chegou; liga e acompanha a transferência
 *  - cancel  {id}  → cancela no banco e aborta a execução no provedor
 * O cliente nunca recebe token, link do arquivo no provedor nem custo estimado de outros workspaces.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const H = { "cache-control": "no-store" };
const no = (code: string, status: number) => NextResponse.json({ ok: false, code }, { status, headers: H });
const COLS = "id, status, video_id, cost_usd, max_cost_usd, media_import_id, media_asset_id, error_code, created_at, updated_at, created_by";

export async function POST(request: NextRequest) {
  if (!sameOrigin(request)) return no("forbidden", 403);
  const raw = await request.text();
  if (raw.length > 4096) return no("invalid_input", 400);
  let body: { workspace?: unknown; action?: unknown; url?: unknown; id?: unknown };
  try {
    body = JSON.parse(raw);
  } catch {
    return no("invalid_input", 400);
  }
  const ws = typeof body.workspace === "string" && UUID.test(body.workspace) ? body.workspace : null;
  const id = typeof body.id === "string" && UUID.test(body.id) ? body.id : null;
  const action = ["status", "start", "poll", "cancel"].includes(String(body.action)) ? String(body.action) : null;
  if (!ws || !action) return no("invalid_input", 400);

  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return no("unauthorized", 401);
  const { data: wsRow } = await supabase.from("workspaces").select("id").eq("id", ws).maybeSingle();
  if (!wsRow) return no("not_found", 404);
  const av = availability();

  if (action === "status") return NextResponse.json({ ok: true, available: av.available, reason: av.available ? null : av.reason }, { headers: H });

  if (action === "start") {
    if (!av.available) return no(av.reason, 409);
    const c = typeof body.url === "string" ? classifyImportUrl(body.url) : null;
    if (!c || c.kind !== "youtube") return no("invalid_url", 422);
    const r = await startProviderImport(supabase, av, ws, c.videoId, c.canonical);
    return r.ok ? NextResponse.json({ ok: true, id: r.id, status: r.status }, { status: 202, headers: H }) : no(r.code, r.status);
  }

  if (!id) return no("invalid_input", 400);
  // provider_imports e media_imports não estão nos tipos gerados do app: leitura sem tipagem (RLS aplica o isolamento)
  const sb = supabase as unknown as { from: (t: string) => { select: (c: string) => { eq: (k: string, v: string) => { eq: (k: string, v: string) => { maybeSingle: () => Promise<{ data: unknown }> } } } } };
  const read = async () => (await sb.from("provider_imports").select(COLS).eq("id", id).eq("workspace_id", ws).maybeSingle()).data as
    | { id: string; status: string; video_id: string; cost_usd: number; max_cost_usd: number; media_import_id: string | null; media_asset_id: string | null; error_code: string | null; created_at: string; updated_at: string; created_by: string }
    | null;
  let row = await read();
  if (!row) return no("not_found", 404);

  if (action === "cancel") {
    const ok = await cancelProviderImport(supabase, av, id);
    if (!ok) return no("forbidden", 403);
    // mesmo com a integração desligada depois do início: aborta se houver token, para não gastar à toa
    if (!av.available && process.env.APIFY_API_TOKEN && row.status === "running") {
      const { data: rr } = await sb.from("provider_imports").select("run_id").eq("id", id).eq("workspace_id", ws).maybeSingle();
      const runId = (rr as { run_id?: string } | null)?.run_id;
      if (runId) await abortRun({ token: process.env.APIFY_API_TOKEN, actorId: "", base: process.env.APIFY_API_BASE || undefined }, runId).catch(() => null);
    }
    return NextResponse.json({ ok: true }, { headers: H });
  }

  // ---------------------------------------------------------------- poll
  const mine = row.created_by === auth.user.id;
  if (mine && av.available && row.status === "running") {
    const { data: rr } = await sb.from("provider_imports").select("run_id").eq("id", id).eq("workspace_id", ws).maybeSingle();
    const runId = (rr as { run_id?: string } | null)?.run_id;
    const age = (Date.now() - new Date(row.created_at).getTime()) / 1000;
    if (runId && age > RUN_TIMEOUT_SECS + 300) await abortRun(av.cfg, runId).catch(() => null); // passou do prazo: aborta
    if (runId) await syncRun(supabase, av, runId).catch(() => null); // reserva do webhook
    row = (await read()) ?? row;
  }
  if (mine && av.available && row.status === "succeeded") {
    const { data: file } = await supabase.rpc("provider_import_file" as never, { p_id: id, p_server_key: av.key } as never);
    if (typeof file === "string") {
      const { data: imp, error } = await supabase.rpc("begin_media_import", { p_workspace: ws, p_source: "direct", p_url: file });
      const mi = imp as { id: string; status: string } | null;
      if (!error && mi) {
        await supabase.rpc("provider_import_link" as never, { p_id: id, p_media_import: mi.id, p_server_key: av.key } as never);
        if (["queued", "downloading", "paused"].includes(mi.status)) {
          after(() => drive(supabase, request, ws, mi.id, { source: "direct", url: file, host: new URL(file).hostname }));
        }
      }
    }
    row = (await read()) ?? row;
  }
  if (mine && av.available && row.status === "importing") {
    await supabase.rpc("provider_import_finish" as never, { p_id: id, p_server_key: av.key } as never);
    row = (await read()) ?? row;
  }
  let transfer: { status: string; bytes_done: number; bytes_total: number | null; error_code: string | null } | null = null;
  if (row.media_import_id) {
    transfer = (await sb.from("media_imports").select("status, bytes_done, bytes_total, error_code").eq("id", row.media_import_id).eq("workspace_id", ws).maybeSingle()).data as typeof transfer;
  }
  const { created_by: _c, ...pub } = row; // eslint-disable-line @typescript-eslint/no-unused-vars
  return NextResponse.json({ ok: true, import: pub, transfer }, { headers: H });
}
