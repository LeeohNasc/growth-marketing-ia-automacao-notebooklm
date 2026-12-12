"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState, useTransition } from "react";
import { AlertTriangle, CircleAlert, ExternalLink, PanelRightOpen, PauseCircle, RotateCcw } from "lucide-react";
import { EDITABLE_STATUSES, type JobStatus } from "@reelsflow/domain";
import { JobSheet } from "@/components/job-sheet";
import { JobStatusBadge } from "@/components/job-status";
import { ContentCell, ProfileCell, ReasonLine, isDangerRow } from "@/components/publications/pub-cells";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm";
import { NativeSelect } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { JobListItem } from "@/lib/jobs";
import { cn } from "@/lib/utils";
import { cancelJobsAction, retryJobsAction } from "./actions";

type Props = {
  slug: string;
  items: JobListItem[];
  thumbs: Record<string, string>;
  total: number;
  page: number;
  pageSize: number;
  groups: { key: string; label: string; count: number | null }[];
  filters: { group: string; campaign: string; account: string };
  campaigns: { id: string; name: string }[];
  accounts: { id: string; display_name: string }[];
  canEdit: boolean;
  queuePaused: boolean;
  tz: string;
};

/** Estados que a ação "Tentar novamente" aceita (mesmo filtro de retryJobsAction). */
const RETRYABLE = new Set(["failed_permanent", "failed_retryable", "needs_review"]);

export function QueueView(p: Props) {
  const router = useRouter();
  const sp = useSearchParams();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [openId, setOpenId] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const ask = useConfirm();
  const fmt = new Intl.DateTimeFormat("pt-BR", { day: "2-digit", month: "2-digit", year: "2-digit", hour: "2-digit", minute: "2-digit", timeZone: p.tz });
  const go = (patch: Record<string, string | null>) => {
    const n = new URLSearchParams(sp.toString());
    for (const [k, v] of Object.entries(patch)) {
      if (v) n.set(k, v);
      else n.delete(k);
    }
    if (!("page" in patch)) n.delete("page");
    router.push(`/w/${p.slug}/queue?${n.toString()}`);
  };
  const run = (fn: () => Promise<{ ok: boolean; message?: string }>) =>
    start(async () => {
      const r = await fn();
      setMsg(r.message ? { ok: r.ok, text: r.message } : null);
      setSelected(new Set());
      router.refresh();
    });
  const sel = [...selected];
  const selRetryable = p.items.filter((i) => selected.has(i.id) && RETRYABLE.has(i.status)).length;
  const pages = Math.max(1, Math.ceil(p.total / p.pageSize));
  const toggle = (id: string) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const selectable = (j: JobListItem) => p.canEdit && EDITABLE_STATUSES.includes(j.status as JobStatus);
  const problems = p.filters.group === "problems";
  const when = (j: JobListItem) => (
    <>
      <button type="button" className="text-left text-tech hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" onClick={() => setOpenId(j.id)} aria-label={`Detalhes da publicação de ${fmt.format(new Date(j.scheduled_at))}`}>
        {fmt.format(new Date(j.scheduled_at))}
      </button>
      {j.published_at && <span className="block text-xs text-muted-foreground">efetiva {fmt.format(new Date(j.published_at))}</span>}
    </>
  );
  const actions = (j: JobListItem) => (
    <div className="flex items-center justify-end gap-1">
      {j.permalink && (
        <Button asChild size="sm" variant="ghost">
          <a href={j.permalink} target="_blank" rel="noopener noreferrer" title={j.externalId ?? undefined}>
            Ver na rede <ExternalLink aria-hidden />
            <span className="sr-only">(abre em nova aba)</span>
          </a>
        </Button>
      )}
      <Button size="sm" variant="outline" onClick={() => setOpenId(j.id)}>
        <PanelRightOpen aria-hidden /> Detalhes
      </Button>
    </div>
  );
  const check = (j: JobListItem) =>
    p.canEdit && (
      <input
        type="checkbox"
        aria-label={`Selecionar ${j.media ?? "publicação"}`}
        checked={selected.has(j.id)}
        onChange={() => toggle(j.id)}
        disabled={!selectable(j)}
        className="size-4 accent-[var(--primary)]"
      />
    );

  return (
    <div className="grid gap-4">
      {p.queuePaused && (
        <Alert variant="warning" className="flex items-center gap-2">
          <PauseCircle className="size-4 shrink-0" aria-hidden />
          A fila do workspace está pausada: nenhuma publicação será enviada até ser retomada.
        </Alert>
      )}

      <div className="relative -mx-1 overflow-x-auto px-1 pb-1">
        <div role="group" aria-label="Situação" className="inline-flex gap-0.5 rounded-xl border bg-card p-1 shadow-xs">
          {p.groups.map((g) => {
            const on = p.filters.group === g.key;
            const alert = g.key === "problems" && (g.count ?? 0) > 0;
            return (
              <button
                key={g.key}
                type="button"
                aria-pressed={on}
                onClick={() => go({ group: g.key === "all" ? "" : g.key })}
                className={cn(
                  "inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-lg px-3 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  on && "bg-secondary text-foreground",
                )}
              >
                {g.key === "problems" && <CircleAlert className={cn("size-4", alert && "text-destructive")} aria-hidden />}
                {g.label}
                {g.count !== null && g.key !== "all" && (
                  <span className={cn("rounded-full px-1.5 text-xs tabular-nums", alert ? "bg-destructive/12 text-destructive" : "bg-muted text-muted-foreground")}>{g.count}</span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {problems && p.total > 0 && (
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-destructive/25 bg-destructive/8 px-4 py-3 text-sm">
          <AlertTriangle className="size-5 shrink-0 text-destructive" aria-hidden />
          <p className="min-w-0 flex-1">
            <b>Falhas definitivas e itens em revisão não são reenviados sozinhos.</b> Corrija a causa e use “Tentar novamente”. Em “Estado incerto”, confira na rede antes, para não publicar duas vezes.
          </p>
          {p.canEdit && selRetryable > 0 && (
            <Button size="sm" variant="outline" disabled={pending} onClick={() => run(() => retryJobsAction(p.slug, sel))}>
              <RotateCcw aria-hidden /> Tentar de novo {selRetryable === 1 ? "a selecionada" : `as ${selRetryable} selecionadas`}
            </Button>
          )}
        </div>
      )}

      <div className="flex flex-wrap items-end gap-3">
        {[
          { id: "account", label: "Perfil", value: p.filters.account, options: [["", "Todos"], ...p.accounts.map((a) => [a.id, a.display_name])] },
          { id: "campaign", label: "Campanha", value: p.filters.campaign, options: [["", "Todas"], ...p.campaigns.map((c) => [c.id, c.name])] },
        ].map((f) => (
          <div key={f.id} className="grid min-w-0 gap-1">
            <Label htmlFor={`f-${f.id}`} className="text-xs text-muted-foreground">
              {f.label}
            </Label>
            <NativeSelect id={`f-${f.id}`} value={f.value} onChange={(e) => go({ [f.id]: e.target.value })} className="w-auto min-w-40 max-w-full">
              {f.options.map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </NativeSelect>
          </div>
        ))}
      </div>

      {msg && (
        <p role="status" className={msg.ok ? "text-sm text-success" : "text-sm text-destructive"}>
          {msg.text}
        </p>
      )}

      {p.canEdit && selected.size > 0 && (
        <div className="sticky top-16 z-10 flex flex-wrap items-center gap-2 rounded-xl border bg-card p-2 shadow-sm">
          <span className="px-2 text-sm font-medium">{selected.size} selecionada(s)</span>
          <Button size="sm" variant="outline" disabled={pending || selRetryable === 0} title={selRetryable === 0 ? "Só falhas e itens em revisão podem ser tentados de novo" : undefined} onClick={() => run(() => retryJobsAction(p.slug, sel))}>
            <RotateCcw aria-hidden /> Tentar novamente{selRetryable > 0 && selRetryable < selected.size ? ` (${selRetryable})` : ""}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            className="text-destructive"
            disabled={pending}
            onClick={async () =>
              (await ask({ title: `Cancelar ${selected.size} publicação(ões)?`, description: "Elas não serão enviadas. O histórico é mantido.", confirmLabel: "Cancelar publicações", cancelLabel: "Voltar", destructive: true })) &&
              run(() => cancelJobsAction(p.slug, sel))
            }
          >
            Cancelar
          </Button>
          <Button size="sm" variant="ghost" className="ml-auto" onClick={() => setSelected(new Set())}>
            Limpar seleção
          </Button>
        </div>
      )}

      {p.items.length === 0 ? (
        <div className="rounded-xl border border-dashed bg-card px-6 py-12 text-center">
          <p className="font-medium">{problems ? "Nada precisa da sua ação agora." : "Nenhuma publicação neste filtro."}</p>
          <p className="mt-1 text-sm text-muted-foreground">
            {problems ? "Falhas e itens para revisar aparecem aqui." : "Troque a situação ou os filtros acima."}
          </p>
        </div>
      ) : (
        <>
          {/* Desktop/tablet: tabela */}
          <div className="relative hidden overflow-x-auto rounded-xl border bg-card shadow-xs md:block" tabIndex={0} role="region" aria-label="Lista de publicações">
            <table className="w-full min-w-[820px] text-sm">
              <thead className="border-b bg-muted/50 text-left text-xs text-muted-foreground">
                <tr>
                  {p.canEdit && (
                    <th className="w-10 px-3 py-2.5">
                      <input
                        type="checkbox"
                        aria-label="Selecionar todas desta página"
                        className="size-4 accent-[var(--primary)]"
                        checked={p.items.some(selectable) && p.items.filter(selectable).every((i) => selected.has(i.id))}
                        onChange={(e) => setSelected(e.target.checked ? new Set(p.items.filter(selectable).map((i) => i.id)) : new Set())}
                      />
                    </th>
                  )}
                  <th className="px-3 py-2.5 font-semibold">Conteúdo</th>
                  <th className="px-3 py-2.5 font-semibold">Perfil</th>
                  <th className="px-3 py-2.5 font-semibold">Horário previsto</th>
                  <th className="px-3 py-2.5 font-semibold">Situação</th>
                  <th className="px-3 py-2.5 text-right font-semibold">Ação</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {p.items.map((j) => (
                  <tr key={j.id} className={cn("align-middle hover:bg-accent/40", isDangerRow(j) && "bg-destructive/[0.03]")}>
                    {p.canEdit && <td className="px-3 py-2.5">{check(j)}</td>}
                    <td className="max-w-72 px-3 py-2.5">
                      <ContentCell job={j} thumb={j.thumbnailPath ? p.thumbs[j.thumbnailPath] : undefined} />
                    </td>
                    <td className="max-w-56 px-3 py-2.5">
                      <ProfileCell job={j} />
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5">{when(j)}</td>
                    <td className="max-w-72 px-3 py-2.5">
                      <JobStatusBadge status={j.status as JobStatus} />
                      <ReasonLine job={j} />
                    </td>
                    <td className="px-3 py-2.5">{actions(j)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Celular: cartões */}
          <ul className="grid gap-3 md:hidden" aria-label="Lista de publicações">
            {p.items.map((j) => (
              <li key={j.id} className={cn("grid gap-3 rounded-xl border bg-card p-3 shadow-xs", isDangerRow(j) && "border-destructive/30")}>
                <div className="flex items-start gap-3">
                  {p.canEdit && <span className="pt-3">{check(j)}</span>}
                  <div className="min-w-0 flex-1">
                    <ContentCell job={j} thumb={j.thumbnailPath ? p.thumbs[j.thumbnailPath] : undefined} />
                  </div>
                </div>
                <div className="grid gap-1.5 text-sm">
                  <ProfileCell job={j} />
                  <div className="text-muted-foreground">{when(j)}</div>
                  <div>
                    <JobStatusBadge status={j.status as JobStatus} />
                    <ReasonLine job={j} />
                  </div>
                </div>
                <div className="flex flex-wrap justify-end gap-2 [&_button]:min-h-10 [&_a]:min-h-10">{actions(j)}</div>
              </li>
            ))}
          </ul>
        </>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3 text-sm text-muted-foreground">
        <span>
          {p.total === 0 ? "Nenhuma publicação" : `Mostrando ${(p.page - 1) * p.pageSize + 1}–${Math.min(p.page * p.pageSize, p.total)} de ${p.total}`} ·{" "}
          <Link href={`/w/${p.slug}/history`} className="font-medium text-primary-on-tint hover:underline">
            Ver histórico de publicadas
          </Link>
        </span>
        {pages > 1 && (
          <nav className="flex items-center gap-2" aria-label="Paginação">
            <Button size="sm" variant="outline" disabled={p.page <= 1} onClick={() => go({ page: String(p.page - 1) })}>
              Anterior
            </Button>
            <span>
              Página {p.page} de {pages}
            </span>
            <Button size="sm" variant="outline" disabled={p.page >= pages} onClick={() => go({ page: String(p.page + 1) })}>
              Próxima
            </Button>
          </nav>
        )}
      </div>

      <JobSheet slug={p.slug} jobId={openId} onClose={() => setOpenId(null)} canEdit={p.canEdit} displayTz={p.tz} />
    </div>
  );
}
