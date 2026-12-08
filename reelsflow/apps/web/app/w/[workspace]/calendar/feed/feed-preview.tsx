"use client";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { ArrowLeft, ArrowRight, ExternalLink, Film, ImageIcon, Layers } from "lucide-react";
import { JOB_STATUS_LABELS, type JobStatus } from "@reelsflow/domain";
import { JobSheet } from "@/components/job-sheet";
import { NetworkIcon } from "@/components/network-icon";
import { NativeSelect } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import { swapJobTimesAction } from "./actions";

export type FeedTile = {
  id: string;
  /** true = publicado de fato (dado real); false = simulação de um item futuro. */
  real: boolean;
  at: string;
  status: string;
  editorial: "planned" | "approved" | null;
  name: string;
  kind: "video" | "image";
  thumbUrl: string | null;
  permalink: string | null;
};

/** Mesma folga da trava de edição do banco (2 min) com margem. */
const FREEZE_MS = 3 * 60_000;

export function FeedPreview(p: {
  slug: string;
  tz: string;
  accounts: { id: string; name: string; platform: string }[];
  accountId: string;
  tiles: FeedTile[];
  canEdit: boolean;
  truncated: boolean;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [dragId, setDragId] = useState<string | null>(null);
  const [overId, setOverId] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [now] = useState(() => Date.now());

  const movable = (t: FeedTile) => p.canEdit && !t.real && (t.status === "draft" || t.status === "scheduled") && Date.parse(t.at) > now + FREEZE_MS;
  const fmt = (iso: string) => new Intl.DateTimeFormat("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", timeZone: p.tz }).format(new Date(iso));

  const swap = (a: string, b: string) => {
    if (a === b) return;
    start(async () => {
      const r = await swapJobTimesAction(p.slug, a, b);
      setMsg(r.ok ? { ok: true, text: "Ordem atualizada. Os horários foram trocados; nada foi aprovado nem publicado." } : { ok: false, text: r.message });
      router.refresh();
    });
  };
  const neighbor = (i: number, dir: -1 | 1) => {
    for (let k = i + dir; k >= 0 && k < p.tiles.length; k += dir) if (movable(p.tiles[k]!)) return p.tiles[k]!;
    return null;
  };
  const future = p.tiles.filter((t) => !t.real).length;
  const account = p.accounts.find((a) => a.id === p.accountId);

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,32rem)_1fr]">
      <div className="grid content-start gap-3">
        <div className="flex flex-wrap items-end gap-2">
          <div className="grid gap-1">
            <Label htmlFor="feed-account">Perfil</Label>
            <NativeSelect id="feed-account" value={p.accountId} onChange={(e) => router.push(`/w/${p.slug}/calendar/feed?account=${e.target.value}`)} className="h-9 w-auto">
              {p.accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </NativeSelect>
          </div>
          {account && <NetworkIcon platform={account.platform} className="mb-2 size-5" />}
        </div>
        <p className="min-h-5 text-sm" role="status">
          {pending ? <span className="text-muted-foreground">Salvando…</span> : msg && <span className={msg.ok ? "text-success" : "text-destructive"}>{msg.text}</span>}
        </p>
        {p.tiles.length === 0 ? (
          <p className="rounded-xl border border-dashed p-6 text-sm text-muted-foreground">Nada planejado, agendado ou publicado neste perfil ainda.</p>
        ) : (
          <ul className="grid grid-cols-3 gap-0.5 overflow-hidden rounded-xl border bg-border" aria-label={`Feed de ${account?.name ?? "perfil"}`}>
            {p.tiles.map((t, i) => {
              const canMove = movable(t);
              const prev = canMove ? neighbor(i, -1) : null;
              const next = canMove ? neighbor(i, 1) : null;
              return (
                <li
                  key={t.id}
                  className={cn("group relative aspect-[4/5] bg-muted", dragId && overId === t.id && canMove && "ring-2 ring-inset ring-primary")}
                  onDragOver={(e) => {
                    if (dragId && canMove) {
                      e.preventDefault();
                      setOverId(t.id);
                    }
                  }}
                  onDragLeave={() => setOverId((o) => (o === t.id ? null : o))}
                  onDrop={(e) => {
                    e.preventDefault();
                    const from = dragId;
                    setDragId(null);
                    setOverId(null);
                    if (from && canMove) swap(from, t.id);
                  }}
                >
                  <button
                    type="button"
                    draggable={canMove}
                    onDragStart={(e) => {
                      setDragId(t.id);
                      e.dataTransfer.effectAllowed = "move";
                    }}
                    onDragEnd={() => setDragId(null)}
                    onClick={() => (t.real && t.permalink ? window.open(t.permalink, "_blank", "noopener") : setOpenId(t.id))}
                    className={cn("block size-full outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring", canMove && "cursor-grab active:cursor-grabbing", dragId === t.id && "opacity-50", !t.real && "opacity-90")}
                    aria-label={`${t.real ? "Publicado" : "Simulação"} · ${t.name} · ${fmt(t.at)} · ${t.editorial === "planned" ? "Planejado" : t.editorial === "approved" ? "Aprovado" : (JOB_STATUS_LABELS[t.status as JobStatus] ?? t.status)}`}
                  >
                    {t.thumbUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element -- URL assinada temporária
                      <img src={t.thumbUrl} alt="" loading="lazy" className="size-full object-cover" />
                    ) : (
                      <span className="grid size-full place-items-center text-muted-foreground">{t.kind === "image" ? <ImageIcon className="size-6" /> : <Film className="size-6" />}</span>
                    )}
                    <span className="absolute right-1 top-1 rounded bg-black/60 p-0.5 text-white" title={t.kind === "image" ? "Imagem" : "Reel"}>
                      {t.kind === "image" ? <ImageIcon className="size-3.5" aria-hidden /> : <Film className="size-3.5" aria-hidden />}
                    </span>
                    <span
                      className={cn(
                        "absolute left-1 top-1 rounded px-1 text-[10px] font-medium",
                        t.real ? "bg-success text-white" : t.editorial === "planned" ? "border border-dashed border-white bg-black/60 text-white" : "bg-primary text-primary-foreground",
                      )}
                    >
                      {t.real ? "Publicado" : t.editorial === "planned" ? "Planejado" : t.editorial === "approved" ? "Aprovado" : "Agendado"}
                    </span>
                    <span className="absolute inset-x-0 bottom-0 flex items-center justify-between gap-1 bg-black/55 px-1 py-0.5 text-[10px] text-white">
                      <span className="truncate">{fmt(t.at)}</span>
                      {t.real && t.permalink && <ExternalLink className="size-3 shrink-0" aria-hidden />}
                    </span>
                  </button>
                  {canMove && (prev || next) && (
                    <span className="absolute bottom-5 right-1 flex gap-0.5 opacity-100 sm:opacity-0 sm:group-focus-within:opacity-100 sm:group-hover:opacity-100">
                      {prev && (
                        <button type="button" disabled={pending} onClick={() => swap(t.id, prev.id)} className="rounded bg-black/70 p-1 text-white" aria-label={`Mover ${t.name} para antes`}>
                          <ArrowLeft className="size-3" aria-hidden />
                        </button>
                      )}
                      {next && (
                        <button type="button" disabled={pending} onClick={() => swap(t.id, next.id)} className="rounded bg-black/70 p-1 text-white" aria-label={`Mover ${t.name} para depois`}>
                          <ArrowRight className="size-3" aria-hidden />
                        </button>
                      )}
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
      <aside className="grid content-start gap-3 text-sm text-muted-foreground">
        <p>
          <strong className="text-foreground">{future}</strong> item(ns) futuro(s) em simulação e <strong className="text-foreground">{p.tiles.length - future}</strong> publicado(s).
          {p.truncated && " Mostrando os 60 próximos."}
        </p>
        <ul className="grid gap-1.5">
          <li>Arraste um item futuro sobre outro (ou use as setas) para trocar os horários entre eles. A situação não muda: planejado continua planejado.</li>
          <li>Publicados, em andamento e itens a menos de 3 minutos do horário não podem ser movidos.</li>
          <li>Clique em um item futuro para ver detalhes ou abrir no Composer.</li>
          <li className="flex items-start gap-1.5">
            <Layers className="mt-0.5 size-4 shrink-0" aria-hidden /> Carrossel ainda não é suportado: cada imagem é publicada como um post separado.
          </li>
        </ul>
      </aside>
      <JobSheet slug={p.slug} jobId={openId} onClose={() => setOpenId(null)} canEdit={p.canEdit} displayTz={p.tz} />
    </div>
  );
}
