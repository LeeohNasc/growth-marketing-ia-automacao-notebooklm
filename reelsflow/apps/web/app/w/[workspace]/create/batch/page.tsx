import type { Metadata } from "next";
import Link from "next/link";
import { Temporal } from "temporal-polyfill";
import { can } from "@reelsflow/domain";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/page-header";
import { signThumbs } from "@/lib/media";
import { requireWorkspace } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";
import { BatchPlanner, type BatchAccount, type BatchMedia } from "./batch-planner";

export const metadata: Metadata = { title: "Planejar em lote" };

const MEDIA_LIMIT = 500;

export default async function BatchPage({ params }: { params: Promise<{ workspace: string }> }) {
  const { workspace: slug } = await params;
  const { workspace, role } = await requireWorkspace(slug);
  const canEdit = can(role, "editContent");
  const supabase = await createClient();

  const [{ data: media }, { data: accounts }] = await Promise.all([
    supabase
      .from("media_assets")
      .select("id, name, kind, created_at, thumbnail_path, compatibility")
      .eq("workspace_id", workspace.id)
      .eq("status", "ready")
      .in("kind", ["video", "image"])
      .is("deleted_at", null)
      .order("created_at", { ascending: false })
      .limit(MEDIA_LIMIT),
    supabase.from("social_accounts").select("id, display_name, platform, provider, status, paused").eq("workspace_id", workspace.id).neq("status", "disconnected").order("created_at"),
  ]);
  const thumbs = await signThumbs(
    (media ?? []).map((m) => m.thumbnail_path).filter((x): x is string => Boolean(x)),
    3600,
  );
  const today = Temporal.Now.zonedDateTimeISO(workspace.default_timezone).toPlainDate();

  return (
    <div className="grid max-w-[85rem] gap-5">
      <PageHeader
        title="Planejar em lote"
        description="Escolha vários conteúdos, os perfis e o período. O Zellon AI distribui os horários; tudo fica como planejado até ser aprovado e agendado."
        global={false}
      />
      {!canEdit ? (
        <Alert>Seu papel neste workspace é somente leitura.</Alert>
      ) : !(accounts ?? []).length ? (
        <Alert>
          Nenhum perfil conectado.{" "}
          <Link className="underline" href={`/w/${slug}/accounts`}>
            Ver contas
          </Link>
        </Alert>
      ) : !(media ?? []).length ? (
        <div className="grid gap-3 rounded-xl border border-dashed p-6">
          <p className="text-sm text-muted-foreground">A biblioteca ainda não tem vídeos ou imagens prontos.</p>
          <Button asChild size="sm" className="w-fit">
            <Link href={`/w/${slug}/upload`}>Enviar arquivos</Link>
          </Button>
        </div>
      ) : (
        <BatchPlanner
          slug={slug}
          timezone={workspace.default_timezone}
          today={today.toString()}
          truncated={(media ?? []).length >= MEDIA_LIMIT}
          media={(media ?? []).map(
            (m): BatchMedia => ({
              id: m.id,
              name: m.name,
              kind: m.kind as "video" | "image",
              createdAt: m.created_at,
              thumbUrl: m.thumbnail_path ? (thumbs.get(m.thumbnail_path) ?? null) : null,
            }),
          )}
          accounts={(accounts ?? []).map(
            (a): BatchAccount => ({ id: a.id, name: a.display_name, platform: a.platform, paused: Boolean(a.paused) }),
          )}
        />
      )}
    </div>
  );
}
