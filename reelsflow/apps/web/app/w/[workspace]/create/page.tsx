import type { Metadata } from "next";
import type { LucideIcon } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import Link from "next/link";
import { Clapperboard, Columns2, FolderOpen, Newspaper, Plus, Scissors } from "lucide-react";
import { CARD_FORMATS, can, isStaleStudioRender } from "@reelsflow/domain";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/empty-state";
import { Button } from "@/components/ui/button";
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

/** Filtros sobre a situação real de cada projeto (sem dados novos): todos, ainda não prontos, prontos. */
const FILTERS = [
  { key: "all", label: "Projetos recentes" },
  { key: "draft", label: "Rascunhos" },
  { key: "ready", label: "Prontos" },
] as const;
type Filter = (typeof FILTERS)[number]["key"];

type Project = { kind: Kind; id: string; title: string; meta: string; sub?: string; status: CardRenderStatus; stale: boolean; updatedAt: string };

export default async function CreatePage({ params, searchParams }: { params: Promise<{ workspace: string }>; searchParams: Promise<{ e?: string; ok?: string; f?: string }> }) {
  const { workspace: slug } = await params;
  const sp = await searchParams;
  const filter: Filter = sp.f === "draft" || sp.f === "ready" ? sp.f : "all";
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
  const counts: Record<Filter, number> = {
    all: projects.length,
    draft: projects.filter((p) => p.status !== "ready").length,
    ready: projects.filter((p) => p.status === "ready").length,
  };
  const shown = filter === "all" ? projects : projects.filter((p) => (filter === "ready" ? p.status === "ready" : p.status !== "ready"));

  const tools: { kind: Kind; title: string; text: string; cta: string; action: (fd: FormData) => Promise<void>; art: React.ReactNode }[] = [
    {
      kind: "studio",
      title: "Editor de vídeo",
      text: "Junte clipes da Biblioteca, corte, divida, ajuste volume e enquadramento e adicione música.",
      cta: "Novo vídeo",
      action: createStudioAction,
      art: (
        <div className="flex items-center gap-1.5" aria-hidden>
          {["from-violet-500 to-fuchsia-400", "from-teal-500 to-sky-400", "from-amber-400 to-rose-400"].map((g) => (
            <span key={g} className={cn("h-[4.75rem] w-11 rounded-md bg-gradient-to-br shadow-md", g)} />
          ))}
        </div>
      ),
    },
    {
      kind: "card",
      title: "Card Editorial",
      text: "Manchete com sua foto, nome e @, em 4:5, 1:1 ou 9:16. Gera JPEG ou MP4.",
      cta: "Novo Card Editorial",
      action: createCardAction,
      art: (
        <span className="flex h-20 w-16 flex-col gap-1 rounded-md bg-white p-1.5 shadow-md" aria-hidden>
          <i className="h-1.5 w-3/4 rounded-sm bg-neutral-900" />
          <i className="h-1 w-11/12 rounded-sm bg-neutral-300" />
          <i className="flex-1 rounded-sm bg-gradient-to-br from-sky-400 to-indigo-500" />
        </span>
      ),
    },
    {
      kind: "split",
      title: "Tela Dividida",
      text: "Dois vídeos em um Reel vertical: proporção 50/50, 60/40 ou 40/60, com enquadramento e escolha do áudio.",
      cta: "Nova Tela Dividida",
      action: createSplitAction,
      art: <span className="h-20 w-11 rounded-md bg-[linear-gradient(#0f766e_0_50%,#f97316_50%)] shadow-md" aria-hidden />,
    },
  ];

  return (
    <div className="grid max-w-list gap-6">
      <PageHeader title="Studio" description="Crie e edite conteúdo aqui. O arquivo final vai para a Biblioteca, pronto para agendar como qualquer mídia." />
      {sp.e && ERRORS[sp.e] && <Alert variant="destructive">{ERRORS[sp.e]}</Alert>}
      {sp.ok === "deleted" && <Alert variant="success">Card excluído. O arquivo final (se houver) continua na Biblioteca.</Alert>}
      {sp.ok === "studio_deleted" && <Alert variant="success">Projeto excluído. Os vídeos de origem e as exportações continuam na Biblioteca.</Alert>}
      {sp.ok === "split_deleted" && <Alert variant="success">Projeto excluído. Os vídeos de origem e os vídeos finais continuam na Biblioteca.</Alert>}

      <section aria-label="Ferramentas" className="grid gap-4 md:grid-cols-3">
        {tools.map((t) => {
          const k = KIND[t.kind];
          return (
            <div key={t.kind} className="flex flex-col overflow-hidden rounded-xl border bg-card shadow-xs">
              <div className={cn("grid h-28 place-items-center bg-gradient-to-br", k.tile)}>{t.art}</div>
              <div className="flex flex-1 flex-col gap-1.5 p-4">
                <h2 className="flex items-center gap-2 font-semibold">
                  <k.icon className={cn("size-4", k.iconClass)} aria-hidden /> {t.title}
                </h2>
                <p className="text-sm text-muted-foreground">{t.text}</p>
                <div className="mt-auto pt-2">
                  {canEdit ? (
                    <form action={t.action}>
                      <input type="hidden" name="slug" value={slug} />
                      <Button type="submit" size="sm">
                        <Plus /> {t.cta}
                      </Button>
                    </form>
                  ) : (
                    <p className="text-sm text-muted-foreground">Somente editores podem criar projetos.</p>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </section>

      <section aria-label="Auto Clips" className="flex flex-wrap items-center gap-3 rounded-xl border bg-card p-4 shadow-xs">
        <Scissors className="size-5 text-primary" aria-hidden />
        <div className="min-w-0 flex-1">
          <h2 className="font-semibold">Auto Clips</h2>
          <p className="text-sm text-muted-foreground">Transforme um vídeo longo em cortes verticais com legendas, a partir da fala.</p>
        </div>
        {canEdit ? (
          <Button asChild size="sm">
            <Link href={`/w/${slug}/create/clips`}>Criar cortes</Link>
          </Button>
        ) : (
          <p className="text-sm text-muted-foreground">Somente editores podem criar cortes.</p>
        )}
      </section>

      <section aria-labelledby="studio-projetos" className="grid gap-3">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <h2 id="studio-projetos" className="text-base font-semibold">
            Seus projetos
          </h2>
          <nav aria-label="Filtrar projetos" className="flex flex-wrap gap-1 rounded-lg border bg-card p-1">
            {FILTERS.map((f) => (
              <Link
                key={f.key}
                href={f.key === "all" ? `/w/${slug}/create` : `/w/${slug}/create?f=${f.key}`}
                aria-current={filter === f.key ? "page" : undefined}
                className={cn(
                  "inline-flex h-8 items-center gap-1.5 rounded-md px-3 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  filter === f.key && "bg-secondary text-foreground",
                )}
              >
                {f.label}
                <span className="rounded-full bg-muted px-1.5 text-xs tabular-nums">{counts[f.key]}</span>
              </Link>
            ))}
          </nav>
        </div>

        {shown.length === 0 ? (
          <EmptyState
            compact
            icon={FolderOpen}
            title={filter === "all" ? "Nenhum projeto ainda" : filter === "ready" ? "Nenhum projeto pronto" : "Nenhum rascunho"}
            description={filter === "all" ? "Comece por uma das ferramentas acima. Os projetos ficam salvos aqui." : "Veja todos os projetos em Projetos recentes."}
          />
        ) : (
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-[repeat(auto-fill,minmax(11rem,1fr))]">
            {shown.map((p) => {
              const k = KIND[p.kind];
              return (
                <li key={`${p.kind}-${p.id}`}>
                  <Link
                    href={`/w/${slug}/create/${k.path}/${p.id}`}
                    className="group flex h-full flex-col overflow-hidden rounded-xl border bg-card shadow-xs transition-colors hover:border-primary/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <div className={cn("relative grid aspect-[5/3] place-items-center bg-gradient-to-br", k.tile)}>
                      <k.icon className={cn("size-7 text-foreground/60", k.iconClass)} aria-hidden />
                      <span className="absolute left-2 top-2 inline-flex items-center gap-1 rounded-md bg-card/90 px-1.5 py-0.5 text-[0.6875rem] font-semibold">
                        <k.icon className={cn("size-3", k.iconClass)} aria-hidden /> {k.label}
                      </span>
                    </div>
                    <div className="grid gap-1 p-2.5">
                      <p className="truncate text-sm font-medium group-hover:underline">{p.title}</p>
                      {p.sub && <p className="truncate text-xs text-muted-foreground">{p.sub}</p>}
                      <div className="flex flex-wrap items-center justify-between gap-1 text-xs text-muted-foreground">
                        <span className="truncate">{p.meta}</span>
                        {p.stale ? <Badge variant="outline">Exportação interrompida</Badge> : <Badge variant={STATUS[p.status].variant}>{STATUS[p.status].label}</Badge>}
                      </div>
                      <span className="text-[0.6875rem] text-tech text-muted-foreground">Editado {fmt.format(new Date(p.updatedAt))}</span>
                    </div>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
