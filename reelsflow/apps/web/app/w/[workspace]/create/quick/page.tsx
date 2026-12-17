import type { Metadata } from "next";
import { Button } from "@/components/ui/button";
import Link from "next/link";
import { Temporal } from "temporal-polyfill";
import { can, mediaDisplayNames } from "@reelsflow/domain";
import { Alert } from "@/components/ui/alert";
import { maxUploadBytes, storageCapacity } from "@/lib/limits";
import { signThumbs } from "@/lib/media";
import { PageHeader } from "@/components/page-header";
import { ComposerModeSwitch } from "@/components/composer/composer-ui";
import { requireWorkspace } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";
import { QuickPublish, type QuickAccount, type QuickVideo } from "./quick-publish";

export const metadata: Metadata = { title: "Publicação rápida" };

/** Vídeos prontos carregados para a busca local (os planos atuais vão até 200; a margem cobre bibliotecas maiores). */
const VIDEO_LIMIT = 1000;
const THUMB_LIMIT = 200;

export default async function QuickPublishPage({ params, searchParams }: { params: Promise<{ workspace: string }>; searchParams: Promise<{ media?: string; date?: string; from?: string }> }) {
  const { workspace: slug } = await params;
  const sp = await searchParams;
  const { workspace, role } = await requireWorkspace(slug);
  const canEdit = can(role, "editContent");
  const supabase = await createClient();
  const tz = workspace.default_timezone;

  const [{ data: videos }, { data: accounts }, maxBytes, storage] = await Promise.all([
    supabase
      .from("media_assets")
      .select("id, name, kind, duration_ms, size_bytes, default_caption, default_hashtags, source_card_id, created_at, thumbnail_path")
      .eq("workspace_id", workspace.id)
      .eq("status", "ready")
      .in("kind", ["video", "image"])
      .is("deleted_at", null)
      .order("created_at", { ascending: false })
      .limit(VIDEO_LIMIT + 1),
    supabase.from("social_accounts").select("id, display_name, platform, status, paused, settings, avatar_url").eq("workspace_id", workspace.id).neq("status", "disconnected").order("created_at"),
    canEdit ? maxUploadBytes(workspace.id) : Promise.resolve(0),
    storageCapacity(workspace.id),
  ]);

  // Miniaturas assinadas só para os vídeos mais recentes (os demais mostram um ícone).
  const thumbs = await signThumbs(
    (videos ?? [])
      .slice(0, THUMB_LIMIT)
      .map((v) => v.thumbnail_path)
      .filter((x): x is string => Boolean(x)),
    3600,
  );

  // Edição de uma publicação existente (?from=<publicação>): só planejada ou agendada, ainda futura.
  let edit: { jobId: string; caption: string; hashtags: string; timezone: string; accounts: string[]; planned: boolean; media: string; date: string; time: string } | null = null;
  if (canEdit && sp.from && /^[0-9a-f-]{36}$/i.test(sp.from)) {
    const { data: j } = await supabase
      .from("publication_jobs")
      .select("id, status, scheduled_at, timezone, local_date, local_time, media_asset_id, social_account_id, campaign_id, caption_override, campaign_media_id")
      .eq("id", sp.from)
      .eq("workspace_id", workspace.id)
      .maybeSingle();
    if (j && ["draft", "scheduled"].includes(j.status) && j.media_asset_id && Date.parse(j.scheduled_at) > Temporal.Now.instant().epochMilliseconds + 2 * 60_000) {
      const [{ data: cm }, { data: camp }] = await Promise.all([
        j.campaign_media_id ? supabase.from("campaign_media").select("caption_override, hashtags_override").eq("id", j.campaign_media_id).maybeSingle() : Promise.resolve({ data: null }),
        j.campaign_id ? supabase.from("campaigns").select("caption, hashtags, status").eq("id", j.campaign_id).maybeSingle() : Promise.resolve({ data: null }),
      ]);
      edit = {
        jobId: j.id,
        caption: j.caption_override ?? cm?.caption_override ?? camp?.caption ?? "",
        hashtags: (cm?.hashtags_override ?? camp?.hashtags ?? []).join(" "),
        timezone: j.timezone,
        accounts: j.social_account_id ? [j.social_account_id] : [],
        planned: j.status === "draft",
        media: j.media_asset_id,
        date: j.local_date,
        time: j.local_time.slice(0, 5),
      };
    }
  }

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
      paused: Boolean(a.paused),
      needsReauth: a.status === "needs_reauth",
    };
  });
  // Conta padrão: a primeira conta real apta (ativa e não pausada); simulada só se não houver real apta.
  // Conta pausada, sem autorização ou com erro nunca é pré-selecionada: sem conta apta, o campo fica vazio.
  const eligible = accs.filter((a) => !a.paused && (accounts ?? []).find((x) => x.id === a.id)?.status === "active");
  const defaultAccount = eligible.find((a) => a.platform !== "mock")?.id ?? eligible[0]?.id ?? "";
  const ws = (workspace.settings ?? {}) as {
    default_caption?: string;
    default_hashtags?: string[];
  };

  // Nomes repetidos ganham sufixo (1), (2)… pela data de envio — só na exibição.
  const dispNames = mediaDisplayNames((videos ?? []).map((m) => ({ id: m.id, name: m.name, createdAt: m.created_at })));
  return (
    <div className="grid max-w-page gap-5">
      {(!canEdit || accs.length === 0) && <PageHeader title="Publicação rápida" description="Um vídeo ou imagem, um ou mais perfis, um horário. Nada vai ao ar antes do horário." actions={<ComposerModeSwitch slug={slug} current="quick" />} />}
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
          canUseAi={canEdit}
          maxBytes={maxBytes}
          storage={storage}
          timezone={tz}
          truncated={(videos ?? []).length > VIDEO_LIMIT}
          videos={(videos ?? []).slice(0, VIDEO_LIMIT).map(
            (v): QuickVideo => ({
              id: v.id,
              name: dispNames.get(v.id) ?? v.name,
              kind: v.kind === "image" ? "image" : "video",
              durationMs: v.duration_ms,
              sizeBytes: v.size_bytes,
              caption: v.default_caption,
              hashtags: v.default_hashtags ?? [],
              fromCard: Boolean(v.source_card_id),
              thumbUrl: v.thumbnail_path ? (thumbs.get(v.thumbnail_path) ?? null) : null,
            }),
          )}
          accounts={accs}
          defaults={{
            media: edit && (videos ?? []).some((v) => v.id === edit.media) ? edit.media : (videos ?? []).some((v) => v.id === sp.media) ? sp.media! : "",
            account: defaultAccount,
            date: edit?.date ?? startDate.toString(),
            time: edit?.time ?? next.toPlainTime().toString({ smallestUnit: "minute" }),
            today: now.toPlainDate().toString(),
          }}
          canSchedule={can(role, "approveContent")}
          edit={edit ?? undefined}
          workspaceDefaults={{
            caption: ws.default_caption ?? null,
            hashtags: ws.default_hashtags ?? [],
          }}
        />
      )}
    </div>
  );
}
