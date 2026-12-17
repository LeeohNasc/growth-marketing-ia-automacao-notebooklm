"use client";

import { useEffect, useRef, useState } from "react";
import { Ban, CloudDownload, Loader2, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";

// Importação do arquivo por um provedor externo autorizado (Apify). O servidor decide se está disponível:
// sem provedor autorizado, credencial ou orçamento, nada é oferecido além da mensagem de indisponibilidade.
type Status = { available: boolean; reason: string | null };
type Imp = { id: string; status: string; error_code: string | null; media_asset_id: string | null };
type Transfer = { status: string; bytes_done: number | string; bytes_total: number | string | null; error_code: string | null } | null;

const REASON: Record<string, string> = {
  disabled: "A importação automática do YouTube está desativada.",
  not_configured: "A importação automática ainda não foi configurada.",
  actor_not_allowed: "O provedor configurado não está aprovado.",
  not_authorized: "Nenhum provedor com autorização comprovada para baixar vídeos do YouTube.",
};
const ERROR: Record<string, string> = {
  budget: "O limite de custo de importação do workspace foi atingido este mês.",
  busy: "Já existem 2 importações em andamento. Aguarde uma terminar.",
  daily_limit: "Limite diário de importações atingido. Tente amanhã.",
  forbidden: "Você não tem permissão para importar neste workspace.",
  wrong_video: "O provedor devolveu um vídeo diferente do pedido. Nada foi importado.",
  invalid_result: "O provedor não devolveu um arquivo válido. Nada foi importado.",
  provider_timeout: "O provedor demorou demais. Tente de novo.",
  provider_failed: "O provedor não conseguiu obter o arquivo.",
  provider_aborted: "A importação foi interrompida no provedor.",
  timeout: "A importação expirou. Tente de novo.",
};
const msg = (c: string | null) => (c && (ERROR[c] ?? (c.startsWith("provider_") ? "O provedor está indisponível no momento. Tente mais tarde." : c.startsWith("import_") ? "A transferência do arquivo falhou." : null))) || "Não foi possível importar.";
const MB = (n: number) => `${(n / 1024 / 1024).toFixed(1)} MB`;

async function call(body: Record<string, unknown>) {
  const r = await fetch("/api/media/provider", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const j = (await r.json().catch(() => ({}))) as Record<string, unknown>;
  return { ok: r.ok, j };
}

export function ProviderImport({ workspaceId, url, canEdit, disabled, onImported, onAvailability }: {
  workspaceId: string;
  url: string;
  canEdit: boolean;
  disabled?: boolean;
  onImported: (mediaAssetId: string) => void;
  onAvailability?: (available: boolean) => void;
}) {
  const [status, setStatus] = useState<Status | null>(null);
  const [imp, setImp] = useState<Imp | null>(null);
  const [transfer, setTransfer] = useState<Transfer>(null);
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const delivered = useRef<string | null>(null);
  const urlRef = useRef(url);
  const importedCb = useRef(onImported);
  useEffect(() => { importedCb.current = onImported; });

  useEffect(() => {
    let stop = false;
    void call({ workspace: workspaceId, action: "status" }).then(({ ok, j }) => {
      if (stop) return;
      const s = ok ? { available: Boolean(j.available), reason: (j.reason as string) ?? null } : { available: false, reason: "disabled" };
      setStatus(s);
      onAvailability?.(s.available);
    });
    return () => { stop = true; };
  }, [workspaceId]); // eslint-disable-line react-hooks/exhaustive-deps

  // link trocado: esquece o pedido anterior na tela (o pedido continua no servidor e pode ser cancelado lá)
  useEffect(() => {
    if (urlRef.current === url) return;
    urlRef.current = url;
    setImp(null);
    setTransfer(null);
    setError(null);
  }, [url]);

  const active = imp && !["done", "failed", "cancelled"].includes(imp.status);
  useEffect(() => {
    if (!imp || !active) return;
    let stop = false;
    const t = setTimeout(async () => {
      const { ok, j } = await call({ workspace: workspaceId, action: "poll", id: imp.id });
      if (stop) return;
      if (!ok) { setError(msg((j.code as string) ?? null)); return; }
      const next = j.import as Imp;
      setImp(next);
      setTransfer((j.transfer as Transfer) ?? null);
      if (next.status === "failed") setError(msg(next.error_code));
      if (next.status === "done" && next.media_asset_id && delivered.current !== next.id) {
        delivered.current = next.id;
        importedCb.current(next.media_asset_id); // exatamente a mídia desta importação, nunca outra da Biblioteca
      }
    }, 3000);
    return () => { stop = true; clearTimeout(t); };
  }, [imp, active, workspaceId]);

  if (!status) return <p className="flex items-center gap-1.5 text-xs text-muted-foreground" data-testid="provider-checking"><Loader2 className="size-3.5 animate-spin" aria-hidden /> Verificando importação automática…</p>;
  if (!status.available)
    return (
      <p className="rounded-lg border border-dashed bg-muted/30 px-3 py-2 text-xs text-muted-foreground" data-testid="provider-unavailable">
        <span className="font-medium text-foreground">Importação automática indisponível.</span> {REASON[status.reason ?? ""] ?? REASON.disabled} Use o arquivo original abaixo.
      </p>
    );

  const start = async () => {
    setStarting(true);
    setError(null);
    const { ok, j } = await call({ workspace: workspaceId, action: "start", url });
    setStarting(false);
    if (!ok) { setError(msg((j.code as string) ?? null)); return; }
    setImp({ id: j.id as string, status: j.status as string, error_code: null, media_asset_id: null });
  };
  const cancel = async () => {
    if (!imp) return;
    await call({ workspace: workspaceId, action: "cancel", id: imp.id });
    setImp({ ...imp, status: "cancelled" });
    setTransfer(null);
  };

  const done = Number(transfer?.bytes_done ?? 0);
  const total = transfer?.bytes_total == null ? null : Number(transfer.bytes_total);
  const pct = total && total > 0 ? Math.min(100, Math.round((done / total) * 100)) : null;
  const phase = !imp ? null
    : imp.status === "starting" || imp.status === "running" ? "Obtendo o arquivo no provedor…"
    : imp.status === "succeeded" ? "Arquivo obtido. Iniciando a transferência…"
    : imp.status === "importing" ? (transfer?.status === "paused" ? "Transferência pausada. Ela continua enquanto esta página estiver aberta." : "Transferindo para a Biblioteca…")
    : imp.status === "done" ? "Importado para a Biblioteca."
    : imp.status === "cancelled" ? "Importação cancelada." : null;

  return (
    <div className="grid gap-2 rounded-lg border bg-muted/20 p-3 text-xs" data-testid="provider-import">
      {!active && imp?.status !== "done" && (
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" size="sm" disabled={!canEdit || disabled || starting || !url} onClick={start} data-testid="provider-start">
            {starting ? <Loader2 className="animate-spin" aria-hidden /> : imp ? <RotateCcw aria-hidden /> : <CloudDownload aria-hidden />} {imp ? "Tentar de novo" : "Importar vídeo"}
          </Button>
          <span className="text-muted-foreground">Use apenas vídeos seus ou com autorização. Há limite mensal de custo por workspace.</span>
        </div>
      )}
      {phase && <p className="font-medium" data-testid="provider-phase">{phase}</p>}
      {active && (
        <div className="grid gap-1">
          <div className="h-1.5 overflow-hidden rounded-full bg-muted" role="progressbar" aria-label="Progresso da importação" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct ?? undefined}>
            <div className={pct == null ? "h-full w-1/3 animate-pulse rounded-full bg-primary/60" : "h-full rounded-full bg-primary transition-[width]"} style={pct == null ? undefined : { width: `${pct}%` }} />
          </div>
          <div className="flex items-center justify-between gap-2 text-muted-foreground">
            <span data-testid="provider-progress">{imp?.status === "importing" && done > 0 ? (total ? `${MB(done)} de ${MB(total)} (${pct}%)` : `${MB(done)} recebidos`) : "Aguardando o provedor"}</span>
            <Button type="button" size="sm" variant="ghost" onClick={cancel} data-testid="provider-cancel"><Ban aria-hidden /> Cancelar</Button>
          </div>
        </div>
      )}
      {error && <p className="text-destructive" role="alert" data-testid="provider-error">{error}</p>}
    </div>
  );
}
