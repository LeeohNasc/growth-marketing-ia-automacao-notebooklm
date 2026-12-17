"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link2, Loader2, Play, X } from "lucide-react";
import { classifyImportUrl, IMPORT_URL_MESSAGES, type ClassifiedUrl } from "@reelsflow/domain";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { createClient } from "@/lib/supabase/client";
import { makeThumbnail } from "@/lib/upload/thumbnail";
import { getPlaybackUrlAction } from "@/app/w/[workspace]/library/actions";

/**
 * Smart Import: colar um link → origem reconhecida → prévia → importar em segundo plano (com progresso e cancelamento).
 * O download acontece no servidor (POST /api/media/import); o andamento vem da tabela media_imports (RLS).
 * Enquanto a tela está aberta, a miniatura é gerada aqui a partir do arquivo já salvo (o worker não tem ffmpeg).
 */

type Row = {
  id: string; status: "queued" | "downloading" | "paused" | "saving" | "done" | "failed" | "cancelled"; bytes_done: number; bytes_total: number | null;
  name: string | null; duration_s: number | null; media_asset_id: string | null; duplicate: boolean; error_code: string | null;
  updated_at?: string | null; lease_until?: string | null;
};
const ACTIVE = ["queued", "downloading", "paused", "saving"];
const ROW_COLS = "id, status, bytes_done, bytes_total, name, duration_s, media_asset_id, duplicate, error_code, updated_at, lease_until";
/** Acima disso a miniatura não é gerada no navegador (exigiria baixar o arquivo inteiro). */
const THUMB_MAX_BYTES = 100 * 1024 * 1024;
type Inspect =
  | { source: "youtube"; short: boolean; info: { title: string; author: string | null; thumbnail: string | null; durationS: number | null } | null; message: string }
  | { source: "direct" | "gdrive" | "dropbox"; host: string; limit?: number; ok: true; mime: string | null; size: number | null; name: string }
  | { source: "direct" | "gdrive" | "dropbox"; host: string; limit?: number; ok: false; code: string };

const SOURCE_LABEL: Record<string, string> = { youtube: "YouTube", gdrive: "Google Drive", dropbox: "Dropbox", direct: "Link direto" };

export function importErrorMessage(code: string | null | undefined, maxMb: number): string {
  const m: Record<string, string> = {
    not_public: "O arquivo não está público. No Google Drive, compartilhe como “Qualquer pessoa com o link”; no Dropbox, crie um link de compartilhamento do arquivo.",
    not_accessible: "Não foi possível acessar o arquivo (o servidor recusou ou o link expirou).",
    not_video: "O link não aponta para um vídeo MP4 ou MOV.",
    invalid_video: "O arquivo não é um vídeo MP4/MOV válido.",
    too_large: `O arquivo passa do limite de ${maxMb} MB por vídeo.`,
    too_long: "O vídeo passa de 3 horas.",
    timeout: "O servidor de origem demorou demais para responder.",
    blocked_address: "Esse endereço não é público e não pode ser acessado.",
    unsafe_redirect: "O link redireciona para um endereço não permitido.",
    too_many_redirects: "O link redireciona vezes demais.",
    bad_redirect: "O link redireciona de forma inválida.",
    dns_failed: "Endereço não encontrado. Confira o link.",
    connection_failed: "A conexão com o servidor de origem falhou.",
    storage_full: "Sem espaço de armazenamento: o limite deste espaço de trabalho (ou do serviço, na fase beta) foi atingido. Exclua vídeos da Biblioteca e tente de novo.",
    save_failed: "O arquivo foi baixado, mas não foi possível salvá-lo na Biblioteca.",
    interrupted: "A importação foi interrompida e não pôde ser retomada. Tente de novo.",
    source_changed: "O arquivo de origem mudou durante a importação. Tente de novo.",
  };
  return m[code ?? ""] ?? "A importação falhou. Tente de novo.";
}

const mb = (n: number | null | undefined) => (n ? `${(n / 1024 / 1024).toFixed(n < 10 * 1024 * 1024 ? 1 : 0)} MB` : "");
const dur = (s: number | null | undefined) => (s ? `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}` : "");

export function SmartImport({
  slug, workspaceId, canEdit, maxBytes, onImported, onUrlChange, disabled = false, sourceFilter,
}: { slug: string; workspaceId: string; canEdit: boolean; maxBytes: number; onImported?: (mediaId: string) => void; onUrlChange?: (url: string) => void; disabled?: boolean; sourceFilter?: "youtube" | "file" }) {
  const supabase = useMemo(() => createClient(), []);
  const [url, setUrl] = useState("");
  const [checking, setChecking] = useState(false);
  const [inspect, setInspect] = useState<Inspect | null>(null);
  const [row, setRow] = useState<Row | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const thumbFor = useRef<string | null>(null);
  const notified = useRef<string | null>(null);
  const revision = useRef(0);
  const [embed, setEmbed] = useState<string | null>(null); // prévia oficial só depois do clique (nada do YouTube carrega antes)
  const resumedAt = useRef(0);
  // limite efetivo informado pelo servidor (faixa configurada × plano × storage); sem ele, o padrão de homologação (50 MB)
  const limitBytes = (inspect && inspect.source !== "youtube" && inspect.limit) || Math.min(maxBytes, 50 * 1024 * 1024);
  const maxMb = Math.round(limitBytes / 1024 / 1024);

  const cls: ClassifiedUrl | null = url.trim() ? classifyImportUrl(url) : null;
  const active = row && ACTIVE.includes(row.status);
  const wrongSource = Boolean(cls && cls.kind !== "invalid" && ((sourceFilter === "youtube" && cls.kind !== "youtube") || (sourceFilter === "file" && cls.kind === "youtube")));

  // verifica o link (debounce) assim que a origem é reconhecida
  useEffect(() => {
    if (!cls || cls.kind === "invalid" || wrongSource || active) return;
    const ctl = new AbortController();
    const t = setTimeout(async () => {
      setChecking(true);
      try {
        const r = await fetch("/api/media/import", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ workspace: workspaceId, url, action: "inspect" }), signal: ctl.signal });
        const j = await r.json();
        if (ctl.signal.aborted) return;
        if (j.ok === false && !j.source) setError(j.message ?? "Não foi possível verificar o link.");
        else setInspect(j as Inspect);
      } catch {
        if (!ctl.signal.aborted) setError("Não foi possível verificar o link.");
      } finally {
        if (!ctl.signal.aborted) setChecking(false);
      }
    }, 500);
    return () => {
      ctl.abort();
      clearTimeout(t);
      setChecking(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url, workspaceId, sourceFilter]);

  // acompanha o andamento
  useEffect(() => {
    if (!row || !ACTIVE.includes(row.status)) return;
    let stopped = false;
    const current = revision.current;
    const t = setInterval(async () => {
      const { data } = await supabase.from("media_imports").select(ROW_COLS).eq("id", row.id).maybeSingle();
      if (!stopped && current === revision.current && data) setRow(data as Row);
    }, 1500);
    return () => { stopped = true; clearInterval(t); };
  }, [row, supabase]);

  // retomada automática: pausada, ou transferindo sem execução ativa há mais de 20 s (a cadeia no servidor se perdeu).
  // O lease no banco garante que só uma execução trabalha por vez, mesmo que várias abas peçam.
  useEffect(() => {
    if (!row || !["queued", "downloading", "paused"].includes(row.status)) return;
    const leaseLive = row.lease_until ? new Date(row.lease_until).getTime() > Date.now() : false;
    const idleMs = row.updated_at ? Date.now() - new Date(row.updated_at).getTime() : 0;
    if (row.status !== "paused" && (leaseLive || idleMs < 20_000)) return;
    if (Date.now() - resumedAt.current < 30_000) return;
    void resume();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [row]);

  // miniatura a partir do arquivo salvo (melhor esforço) e aviso de conclusão
  useEffect(() => {
    if (row?.status === "saving" && row.media_asset_id && thumbFor.current !== row.media_asset_id && (row.bytes_total ?? 0) <= THUMB_MAX_BYTES) {
      const id = row.media_asset_id;
      thumbFor.current = id;
      void (async () => {
        const signed = await getPlaybackUrlAction(slug, id).catch(() => null);
        if (!signed) return;
        const blob = await fetch(signed).then((r) => (r.ok ? r.blob() : null)).catch(() => null);
        if (!blob) return;
        const thumb = await makeThumbnail(new File([blob], "v.mp4", { type: blob.type || "video/mp4" })).catch(() => null);
        if (thumb) await supabase.storage.from("media").upload(`${workspaceId}/${id}/thumb.jpg`, thumb, { contentType: "image/jpeg", upsert: false });
      })();
    }
    if (row?.status === "done" && row.media_asset_id && notified.current !== row.id) {
      notified.current = row.id;
      onImported?.(row.media_asset_id);
    }
  }, [row, slug, supabase, workspaceId, onImported]);

  async function start() {
    setStarting(true);
    setError(null);
    try {
      const r = await fetch("/api/media/import", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ workspace: workspaceId, url, action: "start" }) });
      const j = await r.json();
      if (!r.ok || !j.ok) setError(j.message ?? "Não foi possível iniciar a importação.");
      else setRow({ bytes_done: 0, bytes_total: null, name: null, duration_s: null, duplicate: false, error_code: null, ...j.import } as Row);
    } catch {
      setError("Não foi possível iniciar a importação.");
    } finally {
      setStarting(false);
    }
  }
  async function resume() {
    if (!row) return;
    resumedAt.current = Date.now();
    await fetch("/api/media/import", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ workspace: workspaceId, id: row.id, action: "continue" }) }).catch(() => undefined);
  }
  async function cancel() {
    if (!row) return;
    await supabase.rpc("cancel_media_import", { p_id: row.id });
    setRow({ ...row, status: "cancelled" });
  }
  const changeUrl = (next: string) => {
    revision.current += 1;
    notified.current = null;
    onUrlChange?.(next);
    setUrl(next);
    setRow(null);
    setInspect(null);
    setError(null);
    setEmbed(null);
  };
  const reset = () => changeUrl("");

  // porcentagem só com o tamanho total CONFIRMADO pela transferência (Content-Range/Content-Length); sem ele,
  // estado indeterminado com os bytes já recebidos — nunca uma porcentagem estimada
  const total = row?.bytes_total ?? null;
  const pct = row && total ? Math.min(100, Math.floor((row.bytes_done / total) * 100)) : null;

  return (
    <div className="grid gap-2" data-testid="smart-import">
      <div className="flex gap-2">
        <div className="relative min-w-0 flex-1">
          <Link2 className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input
            value={url}
            onChange={(e) => changeUrl(e.target.value)}
            placeholder={sourceFilter === "youtube" ? "Cole o link do YouTube" : sourceFilter === "file" ? "Cole o link do Drive, Dropbox ou MP4" : "Cole um link: Google Drive, Dropbox, URL do vídeo ou YouTube"}
            aria-label="Link do vídeo"
            className="pl-8"
            disabled={disabled || !canEdit || starting || Boolean(active)}
            inputMode="url"
          />
        </div>
        {cls && cls.kind !== "invalid" && <Badge variant="secondary" className="self-center whitespace-nowrap" data-testid="smart-import-source">{SOURCE_LABEL[cls.kind]}{cls.kind === "youtube" && cls.short ? " Shorts" : ""}</Badge>}
      </div>
      {!canEdit && <p className="text-xs text-muted-foreground">Seu papel neste workspace não permite importar vídeos.</p>}
      {cls?.kind === "invalid" && cls.reason !== "empty" && <p className="text-xs text-destructive">{IMPORT_URL_MESSAGES[cls.reason]}</p>}
      {wrongSource && <p className="text-xs text-destructive">{sourceFilter === "youtube" ? "Use um link do YouTube ou escolha Drive, Dropbox ou URL." : "Escolha YouTube para identificar esse vídeo."}</p>}
      {checking && <p className="flex items-center gap-1.5 text-xs text-muted-foreground"><Loader2 className="size-3.5 animate-spin" aria-hidden /> Verificando o link…</p>}

      {!wrongSource && inspect?.source === "youtube" && !row && cls?.kind === "youtube" && (
        <div className="grid gap-2 rounded-lg border p-2" data-testid="smart-import-youtube">
          {embed === cls.videoId ? (
            <iframe
              src={`https://www.youtube-nocookie.com/embed/${encodeURIComponent(cls.videoId)}?rel=0`}
              title={inspect.info?.title ?? "Prévia do YouTube"}
              className={cls.short ? "mx-auto aspect-[9/16] max-h-80 rounded-md" : "aspect-video w-full rounded-md"}
              allow="encrypted-media; picture-in-picture; fullscreen"
              referrerPolicy="strict-origin-when-cross-origin"
              sandbox="allow-scripts allow-same-origin allow-presentation allow-popups"
              data-testid="smart-import-youtube-embed"
            />
          ) : inspect.info?.thumbnail ? (
            <button type="button" onClick={() => setEmbed(cls.videoId)} className="group relative overflow-hidden rounded-md" aria-label="Ver prévia oficial do YouTube">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={inspect.info.thumbnail} alt="" className="aspect-video w-full object-cover" />
              <span className="absolute inset-0 grid place-items-center bg-black/30 transition group-hover:bg-black/45">
                <span className="grid size-10 place-items-center rounded-full bg-black/70 text-white"><Play className="size-4 fill-current" aria-hidden /></span>
              </span>
            </button>
          ) : null}
          <div className="flex min-w-0 items-start gap-2 text-sm">
            <div className="min-w-0 flex-1">
              <p className="truncate font-medium" data-testid="smart-import-youtube-title">{inspect.info?.title ?? "Vídeo do YouTube"}</p>
              <p className="text-xs text-muted-foreground">
                {[inspect.info?.author, inspect.short ? "Shorts" : null, inspect.info?.durationS ? dur(inspect.info.durationS) : "duração indisponível"].filter(Boolean).join(" · ")}
              </p>
            </div>
            <Button type="button" size="sm" variant="ghost" onClick={reset} disabled={disabled} data-testid="smart-import-youtube-remove">
              <X aria-hidden /> Trocar link
            </Button>
          </div>
          {sourceFilter !== "youtube" && <p className="text-xs text-warning">{inspect.message}</p>}
        </div>
      )}

      {!wrongSource && inspect && inspect.source !== "youtube" && !row && (
        inspect.ok ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-2 text-sm" data-testid="smart-import-preview">
            <div className="min-w-0">
              <p className="truncate font-medium">{inspect.name}</p>
              <p className="text-xs text-muted-foreground">
                {[SOURCE_LABEL[inspect.source], inspect.mime === "video/quicktime" ? "MOV" : inspect.mime ? "MP4" : null, mb(inspect.size)].filter(Boolean).join(" · ")}
              </p>
              {inspect.size && inspect.size > limitBytes ? <p className="text-xs text-destructive">{importErrorMessage("too_large", maxMb)}</p> : null}
              {inspect.mime === null && <p className="text-xs text-destructive">{importErrorMessage("not_video", maxMb)}</p>}
            </div>
            <Button type="button" size="sm" onClick={() => void start()} disabled={disabled || !canEdit || starting || inspect.mime === null || Boolean(inspect.size && inspect.size > limitBytes)}>
              {starting && <Loader2 className="animate-spin" aria-hidden />} Importar
            </Button>
          </div>
        ) : (
          <p className="text-xs text-destructive" data-testid="smart-import-inspect-error">{importErrorMessage(inspect.code, maxMb)}</p>
        )
      )}

      {row && (
        <div className="grid gap-1.5 rounded-lg border p-2 text-sm" data-testid="smart-import-progress" data-status={row.status}>
          <div className="flex items-center justify-between gap-2">
            <p className="min-w-0 truncate">
              {row.status === "queued" && "Na fila…"}
              {row.status === "downloading" && (pct !== null ? `Transferindo… ${pct}% (${mb(row.bytes_done) || "0 MB"} de ${mb(total)})` : `Transferindo…${row.bytes_done ? ` ${mb(row.bytes_done)} recebidos` : ""}`)}
              {row.status === "paused" && `Interrompida em ${pct !== null ? `${pct}%` : mb(row.bytes_done) || "0 MB"} — retomando do ponto em que parou…`}
              {row.status === "saving" && "Salvando na Biblioteca…"}
              {row.status === "done" && (row.duplicate ? `Este vídeo já estava na Biblioteca${row.name ? `: ${row.name}` : ""}.` : `Importado: ${row.name ?? "vídeo"}${row.duration_s ? ` (${dur(row.duration_s)})` : ""}.`)}
              {row.status === "cancelled" && "Importação cancelada."}
              {row.status === "failed" && importErrorMessage(row.error_code, maxMb)}
            </p>
            {active ? (
              <div className="flex shrink-0 gap-1">
                {row.status === "paused" && <Button type="button" size="sm" variant="ghost" onClick={() => void resume()} data-testid="smart-import-resume">Retomar</Button>}
                <Button type="button" size="sm" variant="outline" onClick={() => void cancel()}><X aria-hidden /> Cancelar</Button>
              </div>
            ) : (
              <Button type="button" size="sm" variant="ghost" onClick={reset} disabled={disabled}>Novo link</Button>
            )}
          </div>
          {active && (
            <div
              className="h-1.5 overflow-hidden rounded-full bg-secondary" role="progressbar" aria-label="Progresso da importação"
              aria-valuemin={0} aria-valuemax={100} aria-valuenow={row.status === "saving" ? 100 : pct ?? undefined}
              aria-valuetext={row.status === "saving" ? "Salvando" : pct === null ? `Tamanho total desconhecido; ${mb(row.bytes_done) || "0 MB"} recebidos` : `${pct}%`}
              data-testid="smart-import-bar" data-mode={row.status === "saving" || pct !== null ? "determinate" : "indeterminate"}
            >
              <div className={row.status !== "saving" && pct === null ? "h-full w-1/3 animate-pulse bg-primary" : "h-full bg-primary transition-all"} style={row.status === "saving" ? { width: "100%" } : pct === null ? undefined : { width: `${pct}%` }} />
            </div>
          )}
          {row.status === "done" && row.media_asset_id && (
            <div className="flex flex-wrap gap-2 text-xs">
              <Link className="text-primary underline-offset-2 hover:underline" href={`/w/${slug}/library`}>Ver na Biblioteca</Link>
              <Link className="text-primary underline-offset-2 hover:underline" href={`/w/${slug}/create/clips?media=${row.media_asset_id}`}>Criar cortes no Auto Clips</Link>
            </div>
          )}
        </div>
      )}
      {error && <Alert variant="destructive" className="py-2 text-xs">{error}</Alert>}
      {sourceFilter !== "youtube" && <p className="text-[11px] text-muted-foreground">Até {maxMb} MB por vídeo (MP4 ou MOV). Use apenas vídeos seus ou com autorização.{!sourceFilter && " YouTube: só reconhecemos o vídeo; envie o arquivo original."}</p>}
    </div>
  );
}
