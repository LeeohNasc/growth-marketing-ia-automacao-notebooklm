import type { Metadata } from "next";
import { PageHeader } from "@/components/page-header";
import Link from "next/link";
import { Clapperboard, Columns2, Newspaper, Plus } from "lucide-react";
import { CARD_FORMATS, can, isStaleStudioRender } from "@reelsflow/domain";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/empty-state";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type { CardRenderStatus } from "@/lib/database.types";
import { requireWorkspace } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";
import { createCardAction, createSplitAction, createStudioAction } from "./actions";

export const metadata: Metadata = { title: "Editores" };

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

export default async function CreatePage({ params, searchParams }: { params: Promise<{ workspace: string }>; searchParams: Promise<{ e?: string; ok?: string }> }) {
  const { workspace: slug } = await params;
  const sp = await searchParams;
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

  return (
    <div className="grid max-w-5xl gap-6">
      <PageHeader title="Editor de vídeos" description="Monte conteúdos no próprio Zellon AI. O arquivo final vai para a Biblioteca e pode ser agendado como qualquer mídia." />
      {sp.e && ERRORS[sp.e] && <Alert variant="destructive">{ERRORS[sp.e]}</Alert>}
      {sp.ok === "deleted" && <Alert variant="success">Card excluído. O arquivo final (se houver) continua na Biblioteca.</Alert>}
      {sp.ok === "studio_deleted" && <Alert variant="success">Projeto excluído. Os vídeos de origem e as exportações continuam na Biblioteca.</Alert>}
      {sp.ok === "split_deleted" && <Alert variant="success">Projeto excluído. Os vídeos de origem e os vídeos finais continuam na Biblioteca.</Alert>}

      <section className="grid gap-3">
        <h2 className="text-eyebrow text-muted-foreground">Modelos</h2>
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        <Card className="flex flex-col">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Clapperboard className="size-5" aria-hidden /> Editor de vídeo
            </CardTitle>
            <CardDescription>
              Junte vídeos da Biblioteca em sequência: corte, divida, reordene, ajuste volume e enquadramento e adicione música com fade. Gera MP4 vertical pronto para agendar.
            </CardDescription>
          </CardHeader>
          <CardContent className="mt-auto">
            {canEdit ? (
              <form action={createStudioAction}>
                <input type="hidden" name="slug" value={slug} />
                <Button type="submit">
                  <Plus /> Novo vídeo
                </Button>
              </form>
            ) : (
              <p className="text-sm text-muted-foreground">Somente editores podem criar projetos.</p>
            )}
          </CardContent>
        </Card>
        <Card className="flex flex-col">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Newspaper className="size-5" aria-hidden /> Card Editorial
            </CardTitle>
            <CardDescription>
              Manchete com sua foto de perfil, nome e @, seguida de foto, duas fotos ou vídeo. Formatos 4:5, 1:1 e 9:16. Gera JPEG ou MP4 prontos para publicar.
            </CardDescription>
          </CardHeader>
          <CardContent className="mt-auto">
            {canEdit ? (
              <form action={createCardAction}>
                <input type="hidden" name="slug" value={slug} />
                <Button type="submit">
                  <Plus /> Novo Card Editorial
                </Button>
              </form>
            ) : (
              <p className="text-sm text-muted-foreground">Somente editores podem criar cards.</p>
            )}
          </CardContent>
        </Card>
        <Card className="flex flex-col">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Columns2 className="size-5 rotate-90" aria-hidden /> Tela Dividida
            </CardTitle>
            <CardDescription>
              Dois vídeos em um só Reel vertical (1080×1920): um em cima, outro embaixo. Proporção 50/50, 60/40 ou 40/60, enquadramento, trechos e escolha do áudio. Gera MP4 pronto para publicar.
            </CardDescription>
          </CardHeader>
          <CardContent className="mt-auto">
            {canEdit ? (
              <form action={createSplitAction}>
                <input type="hidden" name="slug" value={slug} />
                <Button type="submit">
                  <Plus /> Nova Tela Dividida
                </Button>
              </form>
            ) : (
              <p className="text-sm text-muted-foreground">Somente editores podem criar projetos.</p>
            )}
          </CardContent>
        </Card>
        </div>
      </section>

      <section className="grid gap-3">
        <h2 className="text-eyebrow text-muted-foreground">Seus vídeos editados</h2>
        {(studios?.length ?? 0) === 0 ? (
          <EmptyState compact icon={Clapperboard} title="Nenhum vídeo editado ainda" description="Crie um projeto no Editor de vídeo para montar uma sequência de clipes." />
        ) : (
          <ul className="divide-y rounded-xl border bg-card shadow-xs">
            {studios!.map((p) => {
              const n = Array.isArray((p.config as { clips?: unknown[] } | null)?.clips) ? (p.config as { clips: unknown[] }).clips.length : 0;
              return (
                <li key={p.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                  <Link href={`/w/${slug}/create/studio/${p.id}`} className="min-w-0 flex-1 wrap-anywhere font-medium hover:underline max-sm:basis-full">
                    {p.title}
                  </Link>
                  <span className="text-xs text-muted-foreground">
                    {n} {n === 1 ? "clipe" : "clipes"}
                  </span>
                  {isStaleStudioRender(p.render_status, p.render_started_at) ? (
                    <Badge variant="outline">Exportação interrompida</Badge>
                  ) : (
                    <Badge variant={STATUS[p.render_status].variant}>{STATUS[p.render_status].label}</Badge>
                  )}
                  <span className="text-xs text-tech text-muted-foreground">{fmt.format(new Date(p.updated_at))}</span>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section className="grid gap-3">
        <h2 className="text-eyebrow text-muted-foreground">Seus cards</h2>
        {(cards?.length ?? 0) === 0 ? (
          <EmptyState compact icon={Newspaper} title="Nenhum card ainda" description="Crie um Card Editorial para transformar uma foto ou vídeo em post com manchete." />
        ) : (
          <ul className="divide-y rounded-xl border bg-card shadow-xs">
            {cards!.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                <div className="min-w-0 flex-1">
                  <Link href={`/w/${slug}/create/editorial/${c.id}`} className="font-medium hover:underline">
                    {c.title}
                  </Link>
                  <p className="truncate text-xs text-muted-foreground">{c.headline || "Sem manchete"}</p>
                </div>
                <span className="text-xs text-muted-foreground">
                  {CARD_FORMATS[c.format].label.split(" (")[0]} · {c.media_kind === "video" ? "Vídeo" : c.media_kind === "image_pair" ? "2 imagens" : "Foto"}
                </span>
                <Badge variant={STATUS[c.render_status].variant}>{STATUS[c.render_status].label}</Badge>
                <span className="text-xs text-tech text-muted-foreground">{fmt.format(new Date(c.updated_at))}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="grid gap-3">
        <h2 className="text-eyebrow text-muted-foreground">Suas telas divididas</h2>
        {(splits?.length ?? 0) === 0 ? (
          <EmptyState compact icon={Columns2} title="Nenhuma tela dividida ainda" description="Junte dois vídeos da Biblioteca em um Reel vertical." />
        ) : (
          <ul className="divide-y rounded-xl border bg-card shadow-xs">
            {splits!.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                <Link href={`/w/${slug}/create/split/${p.id}`} className="min-w-0 flex-1 wrap-anywhere font-medium hover:underline max-sm:basis-full">
                  {p.title}
                </Link>
                <span className="text-xs text-muted-foreground">{((p.config ?? {}) as { ratio?: string }).ratio ?? "50/50"}</span>
                {isStaleStudioRender(p.render_status, p.render_started_at) ? (
                  <Badge variant="outline">Exportação interrompida</Badge>
                ) : (
                  <Badge variant={STATUS[p.render_status].variant}>{STATUS[p.render_status].label}</Badge>
                )}
                <span className="text-xs text-tech text-muted-foreground">{fmt.format(new Date(p.updated_at))}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
