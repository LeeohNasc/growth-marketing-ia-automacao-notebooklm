import type { Metadata } from "next";
import { Button } from "@/components/ui/button";
import Link from "next/link";
import { Temporal } from "temporal-polyfill";
import { can } from "@reelsflow/domain";
import { Alert } from "@/components/ui/alert";
import { maxUploadBytes } from "@/lib/limits";
import { signPaths } from "@/lib/media";
import { PageHeader } from "@/components/page-header";
import { requireWorkspace } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";
import { QuickPublish, type QuickAccount, type QuickVideo } from "./quick-publish";

export const metadata: Metadata = { title: "Criar publicação" };

/** Vídeos prontos carregados para a busca local (os planos atuais vão até 200; a margem cobre bibliotecas maiores). */
const VIDEO_LIMIT = 1000;
const THUMB_LIMIT = 200;

export default async function QuickPublishPage({ params, searchParams }: { params: Promise<{ workspace: string }>; searchParams: Promise<{ media?: string; date?: string }> }) {
  const { workspace: slug } = await params;
  const sp = await searchParams;
  const { workspace, role } = await requireWorkspace(slug);
  const canEdit = can(role, "editContent");
  const supabase = await createClient();
  const tz = workspace.default_timezone;

  const [{ data: videos }, { data: accounts }, maxBytes] = await Promise.all([
    supabase
      .from("media_assets")
      .select("id, name, duration_ms, default_caption, default_hashtags, source_card_id, created_at, thumbnail_path")
      .eq("workspace_id", workspace.id)
      .eq("status", "ready")
      .eq("kind", "video")
      .is("deleted_at", null)
      .order("created_at", { ascending: false })
      .limit(VIDEO_LIMIT + 1),
    supabase.from("social_accounts").select("id, display_name, platform, status, settings, avatar_url").eq("workspace_id", workspace.id).neq("status", "disconnected").order("created_at"),
    canEdit ? maxUploadBytes(workspace.id) : Promise.resolve(0),
  ]);

  // Miniaturas assinadas só para os vídeos mais recentes (os demais mostram um ícone).
  const thumbs = await signPaths(
    (videos ?? [])
      .slice(0, THUMB_LIMIT)
      .map((v) => v.thumbnail_path)
      .filter((x): x is string => Boolean(x)),
    3600,
  );

  // Sugestão de horário: próxima hora cheia com pelo menos 30 min de folga.
  const now = Temporal.Now.zonedDateTimeISO(tz);
  const next = now.add({ minutes: 30 }).round({ smallestUnit: "hour", roundingMode: "ceil" });
  // Data vinda do Calendário (clique no dia): aceita só AAAA-MM-DD válida, de hoje em diante.
  let startDate = next.toPlainDate();
  if (sp.date && /^\d{4}-\d{2}-\d{2}$/.test(sp.date)) {
    try {
      const d = Temporal.PlainDate.from(sp.date, { overflow: "reject" });
      if (Temporal.PlainDate.compare(d, now.toPlainDate()) >= 0 && Temporal.PlainDate.compare(d, startDate) > 0) startDate = d;
    } catch {
      /* data inválida: mantém a sugestão */
    }
  }
  const accs: QuickAccount[] = (accounts ?? []).map((a) => {
    const s = (a.settings ?? {}) as {
      default_caption?: string;
      default_hashtags?: string[];
      username?: string;
    };
    return {
      id: a.id,
      name: a.display_name,
      platform: a.platform,
      username: s.username ?? null,
      avatarUrl: a.avatar_url ?? null,
      defaultCaption: s.default_caption ?? null,
      defaultHashtags: s.default_hashtags ?? [],
    };
  });
  // Conta padrão: a primeira conta real ativa (contas simuladas só se não houver outra).
  const defaultAccount = accs.find((a) => a.platform !== "mock" && (accounts ?? []).find((x) => x.id === a.id)?.status === "active")?.id ?? accs[0]?.id ?? "";
  const ws = (workspace.settings ?? {}) as {
    default_caption?: string;
    default_hashtags?: string[];
  };

  return (
    <div className="grid max-w-[85rem] gap-5">
      {(!canEdit || accs.length === 0) && <PageHeader title="Criar publicação" description="Escolha o vídeo, personalize a legenda, revise a prévia e agende." global={false} />}
      {!canEdit ? (
        <Alert>Seu papel neste workspace é somente leitura. Peça a um administrador acesso de editor para agendar.</Alert>
      ) : accs.length === 0 ? (
        <div className="grid gap-3 rounded-xl border border-dashed p-6">
          <h2 className="font-semibold">Nenhuma conta conectada ainda</h2>
          <p className="text-sm text-muted-foreground">
            Para agendar, este workspace precisa de pelo menos uma rede social conectada. Se nenhuma opção de conexão estiver disponível para você, a conexão é feita pela equipe do Zellon AI. Enquanto
            isso, você pode enviar os vídeos para a biblioteca.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button asChild size="sm">
              <Link href={`/w/${slug}/accounts`}>Ver contas</Link>
            </Button>
            <Button asChild size="sm" variant="outline">
              <Link href={`/w/${slug}/library?enviar=1`}>Enviar vídeos</Link>
            </Button>
          </div>
        </div>
      ) : (
        <QuickPublish
          slug={slug}
          workspaceId={workspace.id}
          maxBytes={maxBytes}
          timezone={tz}
          truncated={(videos ?? []).length > VIDEO_LIMIT}
          videos={(videos ?? []).slice(0, VIDEO_LIMIT).map(
            (v): QuickVideo => ({
              id: v.id,
              name: v.name,
              durationMs: v.duration_ms,
              caption: v.default_caption,
              hashtags: v.default_hashtags ?? [],
              fromCard: Boolean(v.source_card_id),
              thumbUrl: v.thumbnail_path ? (thumbs.get(v.thumbnail_path) ?? null) : null,
            }),
          )}
          accounts={accs}
          defaults={{
            media: (videos ?? []).some((v) => v.id === sp.media) ? sp.media! : "",
            account: defaultAccount,
            date: startDate.toString(),
            time: next.toPlainTime().toString({ smallestUnit: "minute" }),
            today: now.toPlainDate().toString(),
          }}
          workspaceDefaults={{
            caption: ws.default_caption ?? null,
            hashtags: ws.default_hashtags ?? [],
          }}
        />
      )}
    </div>
  );
}
