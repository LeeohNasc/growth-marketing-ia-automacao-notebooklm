import type { Metadata } from "next";
import { PageHeader } from "@/components/page-header";
import Link from "next/link";
import { Megaphone, Plus, Search } from "lucide-react";
import { MODE_LABELS, can } from "@reelsflow/domain";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { QUICK_PREFIX, campaignStatusView, isQuickPublication } from "@/lib/labels";
import { requireWorkspace } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Campanhas" };

const PAGE_SIZE = 25;
const STATUS_FILTERS = {
  current: { label: "Em andamento", statuses: ["draft", "active", "paused"] },
  completed: { label: "Concluídas", statuses: ["completed"] },
  archived: { label: "Arquivadas", statuses: ["archived"] },
  all: { label: "Todas", statuses: ["draft", "active", "paused", "completed", "archived"] },
} as const;
type StatusFilter = keyof typeof STATUS_FILTERS;

export default async function CampaignsPage({
  params,
  searchParams,
}: {
  params: Promise<{ workspace: string }>;
  searchParams: Promise<{ q?: string; status?: string; tipo?: string; pagina?: string }>;
}) {
  const { workspace: slug } = await params;
  const sp = await searchParams;
  const { workspace, role } = await requireWorkspace(slug);
  const supabase = await createClient();
  const status: StatusFilter = sp.status && sp.status in STATUS_FILTERS ? (sp.status as StatusFilter) : "current";
  const tipo = sp.tipo === "rapida" || sp.tipo === "campanha" ? sp.tipo : "todas";
  const q = (sp.q ?? "").trim().slice(0, 80);
  const page = Math.max(1, Math.floor(Number(sp.pagina) || 1));
  // Filtros e paginação no banco: só a página atual (e as publicações dela) é carregada.
  let query = supabase
    .from("campaigns")
    .select("*", { count: "exact" })
    .eq("workspace_id", workspace.id)
    .in("status", [...STATUS_FILTERS[status].statuses]);
  // Curingas do LIKE escapados: a busca é por texto literal.
  if (q) query = query.ilike("name", `%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`);
  if (tipo === "rapida") query = query.like("name", `${QUICK_PREFIX} ·%`);
  if (tipo === "campanha") query = query.not("name", "like", `${QUICK_PREFIX} ·%`);
  const { data: campaigns, count } = await query.order("created_at", { ascending: false }).range((page - 1) * PAGE_SIZE, page * PAGE_SIZE - 1);
  const ids = (campaigns ?? []).map((c) => c.id);
  const [{ data: jobs }, { data: targets }, { data: accounts }, { count: totalAny }] = await Promise.all([
    ids.length
      ? supabase.from("publication_jobs").select("campaign_id, status, scheduled_at").eq("workspace_id", workspace.id).in("campaign_id", ids).neq("status", "cancelled")
      : Promise.resolve({ data: [] as { campaign_id: string | null; status: string; scheduled_at: string }[] }),
    ids.length ? supabase.from("campaign_targets").select("campaign_id, social_account_id").eq("workspace_id", workspace.id).in("campaign_id", ids) : Promise.resolve({ data: [] as { campaign_id: string; social_account_id: string }[] }),
    supabase.from("social_accounts").select("id, display_name").eq("workspace_id", workspace.id),
    supabase.from("campaigns").select("id", { count: "exact", head: true }).eq("workspace_id", workspace.id),
  ]);
  const total = count ?? 0;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const filtered = Boolean(q) || status !== "current" || tipo !== "todas";
  const href = (over: Record<string, string | number | undefined>) => {
    const u = new URLSearchParams();
    const v = { q, status, tipo, pagina: page, ...over };
    if (v.q) u.set("q", String(v.q));
    if (v.status !== "current") u.set("status", String(v.status));
    if (v.tipo !== "todas") u.set("tipo", String(v.tipo));
    if (Number(v.pagina) > 1) u.set("pagina", String(v.pagina));
    const qs = u.toString();
    return `/w/${slug}/campaigns${qs ? `?${qs}` : ""}`;
  };
  // Publicação rápida: identificada pelos perfis (o nome sozinho repete quando é o mesmo vídeo no mesmo horário).
  const accName = new Map((accounts ?? []).map((a) => [a.id, a.display_name]));
  const profilesOf = new Map<string, string[]>();
  for (const t of targets ?? []) profilesOf.set(t.campaign_id, [...(profilesOf.get(t.campaign_id) ?? []), accName.get(t.social_account_id) ?? "perfil removido"]);
  const stats = new Map<string, { total: number; published: number; next: string | null }>();
  const now = new Date().toISOString();
  for (const j of jobs ?? []) {
    if (!j.campaign_id) continue;
    const s = stats.get(j.campaign_id) ?? { total: 0, published: 0, next: null };
    s.total++;
    if (j.status === "published") s.published++;
    if (["scheduled", "queued"].includes(j.status) && j.scheduled_at > now && (!s.next || j.scheduled_at < s.next)) s.next = j.scheduled_at;
    stats.set(j.campaign_id, s);
  }
  const fmt = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: workspace.default_timezone });

  return (
    <div className="grid max-w-page gap-6">
      <PageHeader
        title="Campanhas"
        description="Cada campanha distribui um conjunto de vídeos automaticamente."
        actions={
          can(role, "editContent") && (
            <Button asChild size="lg" variant="outline" className="rounded-xl">
              <Link href={`/w/${slug}/campaigns/new`}>
                <Plus /> Nova campanha
              </Link>
            </Button>
          )
        }
      />
      {(totalAny ?? 0) > 0 && (
        <form method="get" className="flex flex-wrap items-end gap-2" role="search" aria-label="Buscar campanhas">
          <label className="grid min-w-[12rem] flex-1 gap-1 text-sm">
            <span className="text-muted-foreground">Buscar pelo nome</span>
            <span className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
              <input name="q" defaultValue={q} type="search" maxLength={80} className="h-9 w-full rounded-lg border border-input bg-card pl-8 pr-3 text-sm" data-testid="campaigns-search" />
            </span>
          </label>
          <label className="grid gap-1 text-sm">
            <span className="text-muted-foreground">Situação</span>
            <select name="status" defaultValue={status} className="h-9 rounded-lg border border-input bg-card px-2 text-sm" data-testid="campaigns-status">
              {Object.entries(STATUS_FILTERS).map(([k, v]) => (
                <option key={k} value={k}>
                  {v.label}
                </option>
              ))}
            </select>
          </label>
          <label className="grid gap-1 text-sm">
            <span className="text-muted-foreground">Tipo</span>
            <select name="tipo" defaultValue={tipo} className="h-9 rounded-lg border border-input bg-card px-2 text-sm">
              <option value="todas">Todos</option>
              <option value="campanha">Campanhas e lotes</option>
              <option value="rapida">Publicações rápidas</option>
            </select>
          </label>
          <Button type="submit" variant="outline" className="h-9">
            Filtrar
          </Button>
          {filtered && (
            <Link href={href({ q: "", status: "current", tipo: "todas", pagina: 1 })} className="h-9 px-2 text-sm font-medium leading-9 text-primary-on-tint hover:underline">
              Limpar filtros
            </Link>
          )}
        </form>
      )}
      {(totalAny ?? 0) > 0 && (
        <p className="text-sm text-muted-foreground" aria-live="polite" data-testid="campaigns-count">
          {total === 0 ? "Nenhuma campanha encontrada com esses filtros." : `${total} ${total === 1 ? "campanha" : "campanhas"} · ${STATUS_FILTERS[status].label.toLowerCase()}`}
          {status === "current" && " (arquivadas e concluídas ficam nos filtros de situação)"}
        </p>
      )}
      {(totalAny ?? 0) === 0 ? (
        <div className="grid place-items-center gap-2 rounded-xl border border-dashed py-14 text-center">
          <Megaphone className="size-8 text-muted-foreground" aria-hidden />
          <p className="font-medium">Nenhuma campanha</p>
          <p className="text-sm text-muted-foreground">Crie uma campanha para gerar o calendário automaticamente.</p>
        </div>
      ) : (campaigns?.length ?? 0) === 0 ? null : (
        <div className="relative overflow-x-auto rounded-xl border bg-card shadow-xs" tabIndex={0} role="region" aria-label="Lista de campanhas">
          <table className="w-full min-w-[640px] text-sm">
            <thead className="bg-muted/50 text-left text-muted-foreground">
              <tr>
                <th className="px-4 py-2 font-medium">Campanha</th>
                <th className="px-4 py-2 font-medium">Status</th>
                <th className="px-4 py-2 font-medium">Progresso</th>
                <th className="px-4 py-2 font-medium">Próxima publicação</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {campaigns!.map((c) => {
                const s = stats.get(c.id);
                return (
                  <tr key={c.id} className="hover:bg-accent/40">
                    <td className="px-4 py-3">
                      <Link href={`/w/${slug}/campaigns/${c.id}`} className="font-medium hover:underline">
                        {c.name}
                      </Link>
                      {isQuickPublication(c.name) ? (
                        <span className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                          <Badge variant="secondary">Publicação rápida</Badge>
                          {(profilesOf.get(c.id) ?? []).join(", ") || "—"}
                        </span>
                      ) : (
                        <span className="block text-xs text-muted-foreground">{MODE_LABELS[c.mode]}</span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <Badge variant={campaignStatusView(c.status, c.summary).variant}>{campaignStatusView(c.status, c.summary).label}</Badge>
                    </td>
                    <td className="px-4 py-3 tabular-nums">{s ? `${s.published} de ${s.total} publicadas` : "—"}</td>
                    <td className="px-4 py-3 text-tech">{s?.next ? fmt.format(new Date(s.next)) : "—"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {pages > 1 && (
        <nav aria-label="Páginas de campanhas" className="flex items-center justify-between gap-2 text-sm">
          {page > 1 ? (
            <Link href={href({ pagina: page - 1 })} className="font-medium text-primary-on-tint hover:underline">
              ← Anteriores
            </Link>
          ) : (
            <span />
          )}
          <span className="text-muted-foreground">
            Página {page} de {pages}
          </span>
          {page < pages ? (
            <Link href={href({ pagina: page + 1 })} className="font-medium text-primary-on-tint hover:underline">
              Próximas →
            </Link>
          ) : (
            <span />
          )}
        </nav>
      )}
    </div>
  );
}
