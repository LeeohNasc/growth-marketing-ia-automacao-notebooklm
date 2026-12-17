import "server-only";
import type { NextRequest } from "next/server";
import { effectiveImportLimit, importTier } from "@reelsflow/domain";
import { runImport } from "@/lib/import/run-import";
import { runImportStep } from "@/lib/import/engine";
import { tusEndpoint } from "@/lib/upload/endpoint";
import { maxUploadBytes } from "@/lib/limits";
import type { createClient } from "@/lib/supabase/server";

/** Limite do storage remoto (espelha o file_size_limit do bucket 'media'); a faixa (IMPORT_TIER) só vale até ele. */
const STORAGE_MAX = Number(process.env.MEDIA_STORAGE_MAX_BYTES) || 50 * 1024 * 1024;
const STEP_BUDGET_MS = Math.min(Number(process.env.IMPORT_STEP_BUDGET_MS) || 50_000, 240_000);
const SLICE_BYTES = Number(process.env.IMPORT_SLICE_BYTES) || 96 * 1024 * 1024;

export type Supa = Awaited<ReturnType<typeof createClient>>;
/**
 * Uma execução do Long Video Engine (até STEP_BUDGET_MS). Se faltar, encadeia a próxima chamando a própria rota
 * com a mesma sessão; se essa chamada se perder, a tela (ou um novo "start" do mesmo link) retoma do último byte salvo.
 */
export async function drive(supabase: Supa, request: NextRequest, ws: string, id: string, fallback: { source: "direct" | "gdrive" | "dropbox"; url: string; host: string } | null) {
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
export const limitFor = async (ws: string) =>
  effectiveImportLimit({ tier: importTier(process.env.IMPORT_TIER), planBytes: await maxUploadBytes(ws), storageBytes: STORAGE_MAX });

