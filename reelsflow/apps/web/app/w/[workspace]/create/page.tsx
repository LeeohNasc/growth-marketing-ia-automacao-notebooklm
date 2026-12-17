import type { Metadata } from "next";
import type { LucideIcon } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import Link from "next/link";
import { Clapperboard, Columns2, FolderOpen, Newspaper, Plus, Scissors, Search } from "lucide-react";
import { CARD_FORMATS, can, isStaleStudioRender } from "@reelsflow/domain";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/empty-state";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { CardRenderStatus } from "@/lib/database.types";
import { requireWorkspace } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";
import { cn } from "@/lib/utils";
import { createCardAction, createSplitAction, createStudioAction } from "./actions";

export const metadata: Metadata = { title: "Studio" };

const STATUS: Record<CardRenderStatus, { label: string; variant: "secondary" | "warning" | "success" | "outline" }> = {
  draft: { label: "Rascunho", variant: "secondary" },
  rendering: { label: "Renderizando", variant: "warning" },
  processing: { label: "Verificando", variant: "warning" },
  ready: { label: "Pronto", variant: "success" },
  error: { label: "Erro de render", variant: "outline" },
};
const ERRORS: Record<string, string> = {
  forbidden: "Somente editores podem criar cards.",
  create: "Não foi possível criar o card.",
  duplicate: "Não foi possível duplicar o card.",
  delete: "Não foi possível excluir o card.",
};

type Kind = "studio" | "card" | "split";
const KIND: Record<Kind, { label: string; icon: LucideIcon; path: string; tile: string; iconClass?: string }> = {
  studio: { label: "Vídeo", icon: Clapperboard, path: "studio", tile: "from-violet-500/25 to-fuchsia-500/10" },
  card: { label: "Card", icon: Newspaper, path: "editorial", tile: "from-sky-500/25 to-indigo-500/10" },
  split: { label: "Tela dividida", icon: Columns2, path: "split", tile: "from-pink-500/25 to-orange-400/10", iconClass: "rotate-90" },
};

/** Filtros da tabela "Meus projetos" (sobre a situação real de cada projeto; nada novo é calculado). */
const STATUS_FILTERS = [
  { key: "all", label: "Todas as situações" },
  { key: "draft", label: "Rascunho ou em andamento" },
  { key: "ready", label: "Prontos" },
  { key: "error", label: "Com erro" },
] as const;
type StatusFilter = (typeof STATUS_FILTERS)[number]["key"];
const SORTS = [
  { key: "recent", label: "Editados recentemente" },
  { key: "oldest", label: "Mais antigos" },
  { key: "name", label: "Nome (A–Z)" },
] as const;
const PAGE = 20;

type Project = { kind: Kind; id: string; title: string; meta: string; sub?: string; status: CardRenderStatus; stale: boolean; updatedAt: string };

export default async function CreatePage({ params, searchParams }: { params: Promise<{ workspace: string }>; searchParams: Promise<{ e?: string; ok?: string; f?: string; q?: string; tipo?: string; situacao?: string; ordem?: string; pagina?: string }> }) {
  const { workspace: slug } = await params;
  const sp = await searchParams;
  // `f` era o filtro antigo (links salvos continuam funcionando)
  const situacao: StatusFilter = STATUS_FILTERS.some((f) => f.key === (sp.situacao ?? sp.f)) ? ((sp.situacao ?? sp.f) as StatusFilter) : "all";
  const tipo: Kind | "all" = sp.tipo === "studio" || sp.tipo === "card" || sp.tipo === "split" ? sp.tipo : "all";
  const ordem = SORTS.some((o) => o.key === sp.ordem) ? sp.ordem! : "recent";
  const q = (sp.q ?? "").trim().slice(0, 80);
  const { workspace, role } = await requireWorkspace(slug);
  const supabase = await createClient();
  const { data: cards } = await supabase
    .from("editorial_cards")
    .select("id, title, headline, format, media_kind, render_status, updated_at")
    .eq("workspace_id", workspace.id)
    .order("updated_at", { ascending: false })
    .limit(200);
  const { data: splits } = await supabase
    .from("split_projects")
    .select("id, title, config, render_status, render_started_at, updated_at")
    .eq("workspace_id", workspace.id)
    .order("updated_at", { ascending: false })
    .limit(200);
  const { data: studios } = await supabase
    .from("studio_projects")
    .select("id, title, config, render_status, render_started_at, updated_at")
    .eq("workspace_id", workspace.id)
    .order("updated_at", { ascending: false })
    .limit(200);
  const canEdit = can(role, "editContent");
  const fmt = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: workspace.default_timezone });

  const projects: Project[] = [
    ...(studios ?? []).map((p): Project => {
      const n = Array.isArray((p.config as { clips?: unknown[] } | null)?.clips) ? (p.config as { clips: unknown[] }).clips.length : 0;
      return { kind: "studio", id: p.id, title: p.title, meta: `${n} ${n === 1 ? "clipe" : "clipes"}`, status: p.render_status, stale: isStaleStudioRender(p.render_status, p.render_started_at), updatedAt: p.updated_at };
    }),
    ...(cards ?? []).map(
      (c): Project => ({
        kind: "card",
        id: c.id,
        title: c.title,
        sub: c.headline || "Sem manchete",
        meta: `${CARD_FORMATS[c.format].label.split(" (")[0]} · ${c.media_kind === "video" ? "Vídeo" : c.media_kind === "image_pair" ? "2 imagens" : "Foto"}`,
        status: c.render_status,
        stale: false,
        updatedAt: c.updated_at,
      }),
    ),
    ...(splits ?? []).map(
      (p): Project => ({
        kind: "split",
        id: p.id,
        title: p.title,
        meta: ((p.config ?? {}) as { ratio?: string }).ratio ?? "50/50",
        status: p.render_status,
        stale: isStaleStudioRender(p.render_status, p.render_started_at),
        updatedAt: p.updated_at,
      }),
    ),
  ].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const isError = (p: Project) => p.stale || p.status === "error";
  const term = q.toLowerCase();
  const filtered = projects
    .filter((p) => tipo === "all" || p.kind === tipo)
    .filter((p) => !term || p.title.toLowerCase().includes(term) || (p.sub ?? "").toLowerCase().includes(term))
    .filter((p) => (situacao === "all" ? true : situacao === "ready" ? p.status === "ready" && !p.stale : situacao === "error" ? isError(p) : p.status !== "ready" && !isError(p)))
    .sort((a, b) => (ordem === "name" ? a.title.localeCompare(b.title, "pt-BR") : ordem === "oldest" ? a.updatedAt.localeCompare(b.updatedAt) : 0));
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE));
  const page = Math.min(pages, Math.max(1, Number.parseInt(sp.pagina ?? "1", 10) || 1));
  const shown = filtered.slice((page - 1) * PAGE, page * PAGE);
  const anyFilter = Boolean(q) || tipo !== "all" || situacao !== "all";
  const pageHref = (n: number) => {
    const u = new URLSearchParams({ ...(q ? { q } : {}), ...(tipo !== "all" ? { tipo } : {}), ...(situacao !== "all" ? { situacao } : {}), ...(ordem !== "recent" ? { ordem } : {}), pagina: String(n) });
    return `/w/${slug}/create?${u.toString()}#meus-projetos`;
  };

  const tools: { kind: Kind | "clips"; title: string; text: string; cta: string; action?: (fd: FormData) => Promise<void>; href?: string; art: React.ReactNode }[] = [
    {
      kind: "studio",
      title: "Editor de vídeo",
      text: "Junte clipes, corte, ajuste áudio e enquadramento, adicione música.",
      cta: "Novo vídeo",
      action: createStudioAction,
      art: (
        <div className="flex items-center gap-1.5" aria-hidden>
          {["from-violet-500 to-fuchsia-400", "from-teal-500 to-sky-400", "from-amber-400 to-rose-400"].map((g) => (
            <span key={g} className={cn("h-16 w-9 rounded-md bg-gradient-to-br shadow-md", g)} />
          ))}
        </div>
      ),
    },
    {
      kind: "card",
      title: "Card Editorial",
      text: "Manchete com sua foto, nome e @. Gera JPEG ou MP4.",
      cta: "Novo Card Editorial",
      action: createCardAction,
      art: (
        <span className="flex h-16 w-12 flex-col gap-1 rounded-md bg-white p-1.5 shadow-md" aria-hidden>
          <i className="h-1.5 w-3/4 rounded-sm bg-neutral-900" />
          <i className="h-1 w-11/12 rounded-sm bg-neutral-300" />
          <i className="flex-1 rounded-sm bg-gradient-to-br from-sky-400 to-indigo-500" />
        </span>
      ),
    },
    {
      kind: "split",
      title: "Tela Dividida",
      text: "Dois vídeos em um Reel vertical, com enquadramento e áudio.",
      cta: "Nova Tela Dividida",
      action: createSplitAction,
      art: <span className="h-16 w-9 rounded-md bg-[linear-gradient(#0f766e_0_50%,#f97316_50%)] shadow-md" aria-hidden />,
    },
  ];
  tools.splice(1, 0, {
    kind: "clips",
    title: "Auto Clips",
    text: "Cortes verticais com legendas a partir de um vídeo longo.",
    cta: "Criar cortes",
    href: `/w/${slug}/create/clips`,
    art: (
      <span className="flex items-end gap-1" aria-hidden>
        {[10, 14, 8, 12].map((h, i) => (
          <i key={i} className="w-3 rounded-sm bg-gradient-to-t from-emerald-500 to-teal-300 shadow-sm" style={{ height: `${h * 0.25}rem` }} />
        ))}
      </span>
    ),
  });

  return (
    <div className="grid max-w-list gap-6">
      <PageHeader title="Studio" description="Crie e edite conteúdo aqui. O arquivo final vai para a Biblioteca, pronto para agendar como qualquer mídia." />
      {sp.e && ERRORS[sp.e] && <Alert variant="destructive">{ERRORS[sp.e]}</Alert>}
      {sp.ok === "deleted" && <Alert variant="success">Card excluído. O arquivo final (se houver) continua na Biblioteca.</Alert>}
      {sp.ok === "studio_deleted" && <Alert variant="success">Projeto excluído. Os vídeos de origem e as exportações continuam na Biblioteca.</Alert>}
      {sp.ok === "split_deleted" && <Alert variant="success">Projeto excluído. Os vídeos de origem e os vídeos finais continuam na Biblioteca.</Alert>}

      <section aria-label="Ferramentas" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {tools.map((t) => {
          const k = t.kind === "clips" ? { icon: Scissors, tile: "from-emerald-500/20 to-teal-400/10", iconClass: undefined } : KIND[t.kind];
          return (
            <div key={t.kind} className="flex overflow-hidden rounded-xl border bg-card shadow-card xl:flex-col" data-testid={`tool-${t.kind}`}>
              <div className={cn("grid w-24 shrink-0 place-items-center bg-gradient-to-br xl:h-24 xl:w-auto", k.tile)}>{t.art}</div>
              <div className="flex min-w-0 flex-1 flex-col gap-1 p-3.5">
                <h2 className="flex items-center gap-2 text-sm font-semibold">
                  <k.icon className={cn("size-4 text-primary", k.iconClass)} aria-hidden /> {t.title}
                </h2>
                <p className="text-xs text-muted-foreground">{t.text}</p>
                <div className="mt-auto pt-2">
                  {!canEdit ? (
                    <p className="text-xs text-muted-foreground">Somente editores podem criar projetos.</p>
                  ) : t.href ? (
                    <Button asChild size="sm" variant="outline">
                      <Link href={t.href}>
                        <Plus /> {t.cta}
                      </Link>
                    </Button>
                  ) : (
                    <form action={t.action}>
                      <input type="hidden" name="slug" value={slug} />
                      <Button type="submit" size="sm" variant="outline">
                        <Plus /> {t.cta}
                      </Button>
                    </form>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </section>

      <section id="meus-projetos" aria-labelledby="studio-projetos" className="grid gap-3 rounded-2xl border bg-card p-4 shadow-card sm:p-5">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="studio-projetos" className="text-card-title">
            Meus projetos
          </h2>
          <p className="text-xs text-muted-foreground" data-testid="projects-count">
            {filtered.length === projects.length ? `${projects.length} ${projects.length === 1 ? "projeto" : "projetos"}` : `${filtered.length} de ${projects.length} projetos`}
          </p>
        </div>
        <form method="get" action={`/w/${slug}/create#meus-projetos`} className="flex flex-wrap items-center gap-2" aria-label="Filtrar projetos">
          <div className="relative min-w-0 flex-1 basis-full sm:basis-48">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <Input type="search" name="q" defaultValue={q} placeholder="Buscar projeto" aria-label="Buscar projeto pelo nome" className="pl-9" data-testid="projects-search" />
          </div>
          <select name="tipo" defaultValue={tipo} aria-label="Tipo" className="h-9 rounded-md border border-input bg-background px-2 text-sm" data-testid="projects-type">
            <option value="all">Todos os tipos</option>
            <option value="studio">Vídeo</option>
            <option value="card">Card Editorial</option>
            <option value="split">Tela dividida</option>
          </select>
          <select name="situacao" defaultValue={situacao} aria-label="Situação" className="h-9 rounded-md border border-input bg-background px-2 text-sm">
            {STATUS_FILTERS.map((f) => (
              <option key={f.key} value={f.key}>{f.label}</option>
            ))}
          </select>
          <select name="ordem" defaultValue={ordem} aria-label="Ordenar" className="h-9 rounded-md border border-input bg-background px-2 text-sm">
            {SORTS.map((o) => (
              <option key={o.key} value={o.key}>{o.label}</option>
            ))}
          </select>
          <Button type="submit" size="sm" variant="secondary">Filtrar</Button>
          {anyFilter && (
            <Button asChild size="sm" variant="ghost">
              <Link href={`/w/${slug}/create#meus-projetos`}>Limpar filtros</Link>
            </Button>
          )}
        </form>

        {shown.length === 0 ? (
          <EmptyState
            compact
            icon={FolderOpen}
            title={projects.length === 0 ? "Nenhum projeto ainda" : "Nenhum projeto encontrado"}
            description={projects.length === 0 ? "Comece por uma das ferramentas acima. Os projetos ficam salvos aqui." : "Ajuste a busca ou limpe os filtros."}
          />
        ) : (
          <div className="-mx-4 overflow-x-auto sm:mx-0">
            <table className="w-full text-sm" data-testid="projects-table">
              <thead>
                <tr className="border-b text-left text-xs text-muted-foreground">
                  <th scope="col" className="w-full py-2 pl-4 pr-3 font-medium sm:pl-0 md:w-1/2">Nome</th>
                  <th scope="col" className="hidden px-3 py-2 font-medium md:table-cell">Tipo</th>
                  <th scope="col" className="px-3 py-2 font-medium">Situação</th>
                  <th scope="col" className="hidden px-3 py-2 font-medium lg:table-cell">Editado</th>
                  <th scope="col" className="py-2 pl-3 pr-4 text-right font-medium sm:pr-0"><span className="sr-only">Ação</span></th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {shown.map((p) => {
                  const k = KIND[p.kind];
                  const href = `/w/${slug}/create/${k.path}/${p.id}`;
                  return (
                    <tr key={`${p.kind}-${p.id}`} className="hover:bg-accent/40">
                      <td className="max-w-0 py-2.5 pl-4 pr-3 sm:pl-0">
                        <div className="flex min-w-0 items-center gap-3">
                          <span className={cn("grid size-9 shrink-0 place-items-center rounded-lg bg-gradient-to-br", k.tile)} aria-hidden>
                            <k.icon className={cn("size-4 text-foreground/70", k.iconClass)} />
                          </span>
                          <span className="grid min-w-0">
                            <Link href={href} className="truncate font-medium hover:underline">{p.title}</Link>
                            <span className="truncate text-xs text-muted-foreground">
                              <span className="md:hidden">{k.label} · </span>
                              {p.sub ? `${p.sub} · ` : ""}
                              {p.meta}
                            </span>
                          </span>
                        </div>
                      </td>
                      <td className="hidden whitespace-nowrap px-3 py-2.5 text-muted-foreground md:table-cell">{k.label}</td>
                      <td className="whitespace-nowrap px-3 py-2.5">
                        {p.stale ? <Badge variant="outline">Exportação interrompida</Badge> : <Badge variant={STATUS[p.status].variant}>{STATUS[p.status].label}</Badge>}
                      </td>
                      <td className="hidden whitespace-nowrap px-3 py-2.5 text-xs text-muted-foreground lg:table-cell">{fmt.format(new Date(p.updatedAt))}</td>
                      <td className="py-2.5 pl-3 pr-4 text-right sm:pr-0">
                        <Button asChild size="sm" variant="ghost" className="text-primary-on-tint">
                          <Link href={href} aria-label={`Abrir ${p.title}`}>Abrir</Link>
                        </Button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {pages > 1 && (
          <nav aria-label="Páginas de projetos" className="flex items-center justify-between gap-2 border-t pt-3 text-sm">
            <span className="text-muted-foreground">Página {page} de {pages}</span>
            <span className="flex gap-2">
              {page > 1 ? <Button asChild size="sm" variant="outline"><Link href={pageHref(page - 1)}>Anteriores</Link></Button> : null}
              {page < pages ? <Button asChild size="sm" variant="outline"><Link href={pageHref(page + 1)}>Próximos</Link></Button> : null}
            </span>
          </nav>
        )}
      </section>
    </div>
  );
}
