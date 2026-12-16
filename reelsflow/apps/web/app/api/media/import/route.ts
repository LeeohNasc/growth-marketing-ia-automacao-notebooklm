import { after, NextResponse, type NextRequest } from "next/server";
import { classifyImportUrl, IMPORT_URL_MESSAGES } from "@reelsflow/domain";
import { sameOrigin } from "@/lib/billing/server";
import { inspectRemote, runImport, youtubeInfo } from "@/lib/import/run-import";
import { maxUploadBytes } from "@/lib/limits";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * Smart Import. POST JSON {workspace, url, action: "inspect" | "start"}.
 * - inspect: reconhece a origem; YouTube → metadados oficiais (oEmbed); demais → lê só os primeiros bytes (protegido).
 * - start: registra o pedido (begin_media_import: papel editor, duplicado, 2 em andamento, 20/dia) e responde 202;
 *   o download roda em segundo plano (after) com a sessão do usuário. Andamento: tabela media_imports (RLS).
 * YouTube NUNCA é baixado (Termos do YouTube): a resposta pede o arquivo original ou um link direto autorizado.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const no = (code: string, status: number, message: string, extra: Record<string, unknown> = {}) =>
  NextResponse.json({ ok: false, code, message, ...extra }, { status, headers: { "cache-control": "no-store" } });

export async function POST(request: NextRequest) {
  if (!sameOrigin(request)) return no("forbidden", 403, "Origem não permitida.");
  const raw = await request.text();
  if (raw.length > 4096) return no("invalid_input", 400, "Pedido inválido.");
  let body: { workspace?: unknown; url?: unknown; action?: unknown };
  try {
    body = JSON.parse(raw);
  } catch {
    return no("invalid_input", 400, "Pedido inválido.");
  }
  const ws = typeof body.workspace === "string" && UUID.test(body.workspace) ? body.workspace : null;
  const action = body.action === "start" ? "start" : body.action === "inspect" ? "inspect" : null;
  if (!ws || !action || typeof body.url !== "string") return no("invalid_input", 400, "Pedido inválido.");

  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth?.user) return no("unauthorized", 401, "Sessão expirada. Entre novamente.");
  // membro do workspace (RLS): outro workspace → 404, sem revelar nada
  const { data: wsRow } = await supabase.from("workspaces").select("id").eq("id", ws).maybeSingle();
  if (!wsRow) return no("not_found", 404, "Workspace não encontrado.");

  const c = classifyImportUrl(body.url);
  if (c.kind === "invalid") return no(c.reason, 422, IMPORT_URL_MESSAGES[c.reason]);

  if (c.kind === "youtube") {
    const info = action === "inspect" ? await youtubeInfo(c.videoId, c.canonical) : null;
    return NextResponse.json(
      {
        ok: true,
        source: "youtube",
        short: c.short,
        url: c.canonical,
        info,
        importable: false,
        message:
          "O YouTube não permite baixar o arquivo por aqui. Se o vídeo é seu, baixe o original no YouTube Studio (menu ⋮ do vídeo → Baixar) e envie o arquivo, ou cole um link direto autorizado (Google Drive, Dropbox ou URL do arquivo).",
      },
      { status: action === "start" ? 409 : 200, headers: { "cache-control": "no-store" } },
    );
  }

  if (action === "inspect") {
    const r = await inspectRemote(c.fetchUrl);
    return NextResponse.json({ source: c.kind, host: c.host, importable: true, ...r }, { headers: { "cache-control": "no-store" } });
  }

  const { data: imp, error } = await supabase.rpc("begin_media_import", { p_workspace: ws, p_source: c.kind, p_url: c.fetchUrl });
  if (error) {
    const m = error.message ?? "";
    if (/permission/.test(m)) return no("forbidden", 403, "Seu papel neste workspace não permite importar (é preciso ser editor ou administrador).");
    if (/too many active/.test(m)) return no("busy", 429, "Já há 2 importações em andamento neste workspace. Aguarde uma terminar.");
    if (/daily/.test(m)) return no("daily_limit", 429, "Limite de 20 importações por dia neste workspace atingido.");
    return no("failed", 500, "Não foi possível iniciar a importação.");
  }
  const row = imp as { id: string; status: string; media_asset_id: string | null };
  // pedido novo → baixa em segundo plano; existente (em andamento ou já importado) → só devolve
  if (row.status === "queued") {
    const maxBytes = await maxUploadBytes(ws);
    after(() => runImport(supabase, { id: row.id, workspaceId: ws, source: c.kind, url: c.fetchUrl, host: c.host }, { maxBytes }).then(() => undefined));
  }
  return NextResponse.json({ ok: true, import: row }, { status: 202, headers: { "cache-control": "no-store" } });
}
