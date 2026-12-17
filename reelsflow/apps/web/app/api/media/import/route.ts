import { after, NextResponse, type NextRequest } from "next/server";
import { classifyImportUrl, effectiveImportLimit, importTier, IMPORT_URL_MESSAGES } from "@reelsflow/domain";
import { sameOrigin } from "@/lib/billing/server";
import { inspectRemote, runImport, youtubeInfo } from "@/lib/import/run-import";
import { runImportStep } from "@/lib/import/engine";
import { tusEndpoint } from "@/lib/upload/endpoint";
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

/** Limite do storage remoto (espelha o file_size_limit do bucket 'media'); a faixa (IMPORT_TIER) só vale até ele. */
const STORAGE_MAX = Number(process.env.MEDIA_STORAGE_MAX_BYTES) || 50 * 1024 * 1024;
const STEP_BUDGET_MS = Math.min(Number(process.env.IMPORT_STEP_BUDGET_MS) || 50_000, 240_000);
const SLICE_BYTES = Number(process.env.IMPORT_SLICE_BYTES) || 96 * 1024 * 1024;

type Supa = Awaited<ReturnType<typeof createClient>>;
/**
 * Uma execução do Long Video Engine (até STEP_BUDGET_MS). Se faltar, encadeia a próxima chamando a própria rota
 * com a mesma sessão; se essa chamada se perder, a tela (ou um novo "start" do mesmo link) retoma do último byte salvo.
 */
async function drive(supabase: Supa, request: NextRequest, ws: string, id: string, fallback: { source: "direct" | "gdrive" | "dropbox"; url: string; host: string } | null) {
  const { data: s } = await supabase.auth.getSession();
  const token = s.session?.access_token;
  const base = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (!token || !base) return;
  const maxBytes = await limitFor(ws);
  const r = await runImportStep(
    { sb: supabase, tus: { endpoint: tusEndpoint(base), token, apikey: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? "" }, maxBytes, budgetMs: STEP_BUDGET_MS, sliceBytes: SLICE_BYTES },
    id,
  ).catch(() => "failed" as const);
  if (r === "legacy" && fallback) {
    // origem sem suporte a Range: arquivo inteiro numa execução, como antes (só até o limite do storage)
    await runImport(supabase, { id, workspaceId: ws, ...fallback }, { maxBytes });
    return;
  }
  if (r !== "more") return;
  const site = process.env.NEXT_PUBLIC_SITE_URL;
  if (!site) return;
  await fetch(new URL("/api/media/import", site), {
    method: "POST",
    headers: { "content-type": "application/json", origin: new URL(site).origin, cookie: request.headers.get("cookie") ?? "" },
    body: JSON.stringify({ workspace: ws, id, action: "continue" }),
    signal: AbortSignal.timeout(10_000),
  }).catch(() => undefined);
}

/** Limite efetivo por arquivo: menor entre a faixa configurada (IMPORT_TIER), o plano e o storage remoto. */
const limitFor = async (ws: string) =>
  effectiveImportLimit({ tier: importTier(process.env.IMPORT_TIER), planBytes: await maxUploadBytes(ws), storageBytes: STORAGE_MAX });

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const no = (code: string, status: number, message: string, extra: Record<string, unknown> = {}) =>
  NextResponse.json({ ok: false, code, message, ...extra }, { status, headers: { "cache-control": "no-store" } });

export async function POST(request: NextRequest) {
  if (!sameOrigin(request)) return no("forbidden", 403, "Origem não permitida.");
  const raw = await request.text();
  if (raw.length > 4096) return no("invalid_input", 400, "Pedido inválido.");
  let body: { workspace?: unknown; url?: unknown; action?: unknown; id?: unknown };
  try {
    body = JSON.parse(raw);
  } catch {
    return no("invalid_input", 400, "Pedido inválido.");
  }
  const ws = typeof body.workspace === "string" && UUID.test(body.workspace) ? body.workspace : null;
  const action = body.action === "start" ? "start" : body.action === "inspect" ? "inspect" : body.action === "continue" ? "continue" : null;
  const importId = typeof body.id === "string" && UUID.test(body.id) ? body.id : null;
  if (!ws || !action || (action === "continue" ? !importId : typeof body.url !== "string")) return no("invalid_input", 400, "Pedido inválido.");

  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth?.user) return no("unauthorized", 401, "Sessão expirada. Entre novamente.");
  // membro do workspace (RLS): outro workspace → 404, sem revelar nada
  const { data: wsRow } = await supabase.from("workspaces").select("id").eq("id", ws).maybeSingle();
  if (!wsRow) return no("not_found", 404, "Workspace não encontrado.");

  if (action === "continue") {
    // retomar/continuar: só o criador e só se ninguém estiver trabalhando nela (lease, verificado no banco)
    const { data: own } = await supabase.from("media_imports").select("id, status, source, url").eq("id", importId!).eq("workspace_id", ws).maybeSingle();
    if (!own) return no("not_found", 404, "Importação não encontrada.");
    const o = own as { source: string; url: string };
    const fb = o.source === "youtube" ? null : { source: o.source as "direct" | "gdrive" | "dropbox", url: o.url, host: new URL(o.url).hostname };
    after(() => drive(supabase, request, ws, importId!, fb));
    return NextResponse.json({ ok: true }, { status: 202, headers: { "cache-control": "no-store" } });
  }

  const c = classifyImportUrl(body.url as string);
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
    return NextResponse.json({ source: c.kind, host: c.host, importable: true, limit: await limitFor(ws), ...r }, { headers: { "cache-control": "no-store" } });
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
  // novo, pausado ou parado → o engine assume (o lease impede duas execuções na mesma importação); concluído → só devolve
  if (["queued", "downloading", "paused"].includes(row.status)) {
    after(() => drive(supabase, request, ws, row.id, { source: c.kind, url: c.fetchUrl, host: c.host }));
  }
  return NextResponse.json({ ok: true, import: row }, { status: 202, headers: { "cache-control": "no-store" } });
}
