import type { Metadata } from "next";
import Link from "next/link";
import { ExternalLink } from "lucide-react";
import { SOCIAL_PLATFORM_LABELS, type JobStatus, type SocialPlatform } from "@reelsflow/domain";
import { JobStatusBadge } from "@/components/job-status";
import { PageHeader } from "@/components/page-header";
import { ContentCell, ProfileCell, isDangerRow } from "@/components/publications/pub-cells";
import { TechDetails } from "@/components/tech-details";
import { Button } from "@/components/ui/button";
import { listJobs, type JobListItem } from "@/lib/jobs";
import { ERROR_CLASS_LABELS } from "@/lib/labels";
import { signThumbs } from "@/lib/media";
import { requireWorkspace } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Publicadas" };
const PAGE = 50;

/** Resultado: link/ID na rede quando publicou; motivo registrado (rótulo neutro + detalhe técnico) quando falhou. */
function Result({ j }: { j: JobListItem }) {
  if (j.permalink)
    return (
      <div className="grid gap-0.5 text-xs">
        <a href={j.permalink} target="_blank" rel="noopener noreferrer" className="inline-flex w-fit items-center gap-1 font-medium text-primary-on-tint hover:underline">
          Abrir publicação <ExternalLink className="size-3" aria-hidden />
          <span className="sr-only">(abre em nova aba)</span>
        </a>
        {j.externalId && <span className="truncate font-mono text-muted-foreground">ID {j.externalId}</span>}
      </div>
    );
  if (j.externalId)
    return (
      <span className="font-mono text-xs" title="Publicado; link não informado pela plataforma">
        ID {j.externalId}
      </span>
    );
  if (j.last_error_class)
    return (
      <div className="grid gap-1 text-xs">
        <span className="text-destructive">
          {ERROR_CLASS_LABELS[j.last_error_class] ?? "Erro não classificado"}
          {j.attempt_count > 0 && ` · ${j.attempt_count} ${j.attempt_count === 1 ? "tentativa" : "tentativas"}`}
        </span>
        {j.last_error_message && (
          <TechDetails>
            <span className="break-words">{j.last_error_message}</span>
          </TechDetails>
        )}
      </div>
    );
  return <span className="text-muted-foreground">—</span>;
}

export default async function HistoryPage({ params, searchParams }: { params: Promise<{ workspace: string }>; searchParams: Promise<{ page?: string; show?: string; account?: string }> }) {
  const { workspace: slug } = await params;
  const sp = await searchParams;
  const { workspace } = await requireWorkspace(slug);
  const page = Math.max(1, Number(sp.page) || 1);
  const statuses = sp.show === "failed" ? (["failed_permanent"] as const) : sp.show === "published" ? (["published"] as const) : (["published", "failed_permanent"] as const);
  const supabase = await createClient();
  const { data: accounts } = await supabase.from("social_accounts").select("id, display_name, platform, settings").eq("workspace_id", workspace.id).order("display_name");
  const account = accounts?.some((a) => a.id === sp.account) ? sp.account : undefined;
  const { items, total } = await listJobs(workspace.id, { statuses: [...statuses], account, order: "desc", limit: PAGE, offset: (page - 1) * PAGE });
  const thumbs = await signThumbs(items.map((j) => j.thumbnailPath).filter((x): x is string => !!x), 3600);
  const fmt = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: workspace.default_timezone });
  const pages = Math.max(1, Math.ceil(total / PAGE));
  const link = (patch: Record<string, string>) => `/w/${slug}/history?${new URLSearchParams({ ...(sp.show ? { show: sp.show } : {}), ...(account ? { account } : {}), ...patch })}`;
  const thumbOf = (j: JobListItem) => (j.thumbnailPath ? thumbs.get(j.thumbnailPath) : undefined);

  return (
    <div className="grid max-w-page gap-6">
      <PageHeader title="Publicações" description="O que já saiu e o que não foi possível publicar. O registro continua aqui mesmo se o vídeo for excluído." />

      <div className="flex flex-wrap items-end gap-3">
        <div role="group" aria-label="Resultado" className="inline-flex gap-0.5 rounded-xl border bg-card p-1 shadow-xs">
          {[
            ["", "Tudo"],
            ["published", "Publicadas"],
            ["failed", "Falhas"],
          ].map(([v, l]) => {
            const on = (sp.show ?? "") === v;
            return (
              <Link
                key={v}
                href={`/w/${slug}/history?${new URLSearchParams({ ...(v ? { show: v } : {}), ...(account ? { account } : {}) })}`}
                aria-current={on ? "page" : undefined}
                className={cn(
                  "inline-flex h-8 items-center whitespace-nowrap rounded-lg px-3 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  on && "bg-secondary text-foreground",
                )}
              >
                {l}
              </Link>
            );
          })}
        </div>
        <form action={`/w/${slug}/history`} className="flex min-w-0 max-w-full flex-wrap items-end gap-2">
          {sp.show && <input type="hidden" name="show" value={sp.show} />}
          <div className="grid min-w-0 gap-1">
            <label htmlFor="account" className="text-xs text-muted-foreground">
              Perfil
            </label>
            <select id="account" name="account" defaultValue={account ?? ""} className="h-9 w-56 min-w-0 max-w-full rounded-md border border-input bg-card px-2 text-sm">
              <option value="">Todos</option>
              {(accounts ?? []).map((a) => (
                <option key={a.id} value={a.id}>
                  {a.display_name}
                  {(a.settings as { username?: string } | null)?.username ? ` (@${(a.settings as { username: string }).username})` : ""} · {SOCIAL_PLATFORM_LABELS[a.platform as SocialPlatform] ?? a.platform}
                </option>
              ))}
            </select>
          </div>
          <Button type="submit" size="sm" variant="outline" className="h-9">
            Filtrar
          </Button>
        </form>
      </div>

      {items.length === 0 ? (
        <div className="rounded-xl border border-dashed bg-card px-6 py-12 text-center">
          <p className="font-medium">Nada por aqui ainda.</p>
          <p className="mt-1 text-sm text-muted-foreground">Publicações concluídas e falhas definitivas aparecem aqui.</p>
        </div>
      ) : (
        <>
          <div className="relative hidden overflow-x-auto rounded-xl border bg-card shadow-xs md:block" tabIndex={0} role="region" aria-label="Histórico de publicações">
            <table className="w-full min-w-[820px] text-sm">
              <thead className="border-b bg-muted/50 text-left text-xs text-muted-foreground">
                <tr>
                  <th className="px-3 py-2.5 font-semibold">Conteúdo</th>
                  <th className="px-3 py-2.5 font-semibold">Perfil</th>
                  <th className="px-3 py-2.5 font-semibold">Prevista</th>
                  <th className="px-3 py-2.5 font-semibold">Efetiva</th>
                  <th className="px-3 py-2.5 font-semibold">Situação</th>
                  <th className="px-3 py-2.5 font-semibold">Resultado</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {items.map((j) => (
                  <tr key={j.id} className={cn("align-middle", isDangerRow(j) && "bg-destructive/[0.03]")}>
                    <td className="max-w-72 px-3 py-2.5">
                      <ContentCell job={j} thumb={thumbOf(j)} />
                    </td>
                    <td className="max-w-56 px-3 py-2.5">
                      <ProfileCell job={j} />
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-tech">{fmt.format(new Date(j.scheduled_at))}</td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-tech">{j.published_at ? fmt.format(new Date(j.published_at)) : "—"}</td>
                    <td className="px-3 py-2.5">
                      <JobStatusBadge status={j.status as JobStatus} />
                    </td>
                    <td className="max-w-72 px-3 py-2.5">
                      <Result j={j} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <ul className="grid gap-3 md:hidden" aria-label="Histórico de publicações">
            {items.map((j) => (
              <li key={j.id} className={cn("grid gap-2 rounded-xl border bg-card p-3 text-sm shadow-xs", isDangerRow(j) && "border-destructive/30")}>
                <ContentCell job={j} thumb={thumbOf(j)} />
                <ProfileCell job={j} />
                <div className="text-tech text-muted-foreground">
                  Prevista {fmt.format(new Date(j.scheduled_at))}
                  {j.published_at && <span className="block">Efetiva {fmt.format(new Date(j.published_at))}</span>}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <JobStatusBadge status={j.status as JobStatus} />
                </div>
                <Result j={j} />
              </li>
            ))}
          </ul>
        </>
      )}

      {pages > 1 && (
        <nav className="flex items-center justify-center gap-2" aria-label="Paginação">
          {page > 1 && (
            <Button asChild size="sm" variant="outline">
              <Link href={link({ page: String(page - 1) })}>Anterior</Link>
            </Button>
          )}
          <span className="text-sm text-muted-foreground">
            Página {page} de {pages} · {total} registros
          </span>
          {page < pages && (
            <Button asChild size="sm" variant="outline">
              <Link href={link({ page: String(page + 1) })}>Próxima</Link>
            </Button>
          )}
        </nav>
      )}
    </div>
  );
}
