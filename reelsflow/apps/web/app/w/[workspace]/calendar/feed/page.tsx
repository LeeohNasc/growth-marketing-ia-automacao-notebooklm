import type { Metadata } from "next";
import Link from "next/link";
import { can } from "@reelsflow/domain";
import { Alert } from "@/components/ui/alert";
import { PageHeader } from "@/components/page-header";
import { signThumbs } from "@/lib/media";
import { requireWorkspace } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";
import { FeedPreview, type FeedTile } from "./feed-preview";

export const metadata: Metadata = { title: "Prévia do feed" };

const FUTURE_LIMIT = 60;
const PAST_LIMIT = 30;

export default async function FeedPage({ params, searchParams }: { params: Promise<{ workspace: string }>; searchParams: Promise<{ account?: string }> }) {
  const { workspace: slug } = await params;
  const sp = await searchParams;
  const { workspace, role } = await requireWorkspace(slug);
  const supabase = await createClient();
  const { data: accounts } = await supabase.from("social_accounts").select("id, display_name, platform").eq("workspace_id", workspace.id).neq("status", "disconnected").order("created_at");
  const list = accounts ?? [];
  const account = list.find((a) => a.id === sp.account) ?? list.find((a) => a.platform === "instagram") ?? list[0];

  if (!account) {
    return (
      <div className="grid max-w-[85rem] gap-5">
        <PageHeader title="Prévia do feed" global={false} />
        <Alert>
          Nenhum perfil conectado. <Link className="underline" href={`/w/${slug}/accounts`}>Ver contas</Link>
        </Alert>
      </div>
    );
  }

  const nowIso = new Date().toISOString();
  const [{ data: future }, { data: past }] = await Promise.all([
    supabase
      .from("publication_jobs")
      .select("id, status, scheduled_at, published_at, media_asset_id, campaign_id")
      .eq("workspace_id", workspace.id)
      .eq("social_account_id", account.id)
      .in("status", ["draft", "scheduled", "queued"])
      .gte("scheduled_at", nowIso)
      .order("scheduled_at", { ascending: true })
      .limit(FUTURE_LIMIT),
    supabase
      .from("publication_jobs")
      .select("id, status, scheduled_at, published_at, media_asset_id, campaign_id")
      .eq("workspace_id", workspace.id)
      .eq("social_account_id", account.id)
      .eq("status", "published")
      .order("published_at", { ascending: false })
      .limit(PAST_LIMIT),
  ]);
  const rows = [...(future ?? []), ...(past ?? [])];
  const mediaIds = [...new Set(rows.map((r) => r.media_asset_id).filter((x): x is string => Boolean(x)))];
  const campIds = [...new Set(rows.map((r) => r.campaign_id).filter((x): x is string => Boolean(x)))];
  const [{ data: media }, { data: camps }, { data: ext }] = await Promise.all([
    mediaIds.length ? supabase.from("media_assets").select("id, name, kind, thumbnail_path").in("id", mediaIds) : Promise.resolve({ data: [] as { id: string; name: string; kind: string; thumbnail_path: string | null }[] }),
    campIds.length ? supabase.from("campaigns").select("id, status, editorial_status").in("id", campIds) : Promise.resolve({ data: [] as { id: string; status: string; editorial_status: string }[] }),
    (past ?? []).length ? supabase.from("external_publications").select("job_id, permalink").in("job_id", (past ?? []).map((p) => p.id)) : Promise.resolve({ data: [] as { job_id: string; permalink: string | null }[] }),
  ]);
  const m = new Map((media ?? []).map((x) => [x.id, x]));
  const c = new Map((camps ?? []).map((x) => [x.id, x]));
  const links = new Map((ext ?? []).map((x) => [x.job_id, x.permalink]));
  const thumbs = await signThumbs((media ?? []).map((x) => x.thumbnail_path).filter((x): x is string => Boolean(x)), 3600);

  const tile = (r: (typeof rows)[number], real: boolean): FeedTile => {
    const md = r.media_asset_id ? m.get(r.media_asset_id) : undefined;
    const cp = r.campaign_id ? c.get(r.campaign_id) : undefined;
    return {
      id: r.id,
      real,
      at: real ? (r.published_at ?? r.scheduled_at) : r.scheduled_at,
      status: r.status,
      editorial: r.status === "draft" && cp?.status === "draft" ? (cp.editorial_status as "planned" | "approved") : null,
      name: md?.name ?? "—",
      kind: md?.kind === "image" ? "image" : "video",
      thumbUrl: md?.thumbnail_path ? (thumbs.get(md.thumbnail_path) ?? null) : null,
      permalink: real ? (links.get(r.id) ?? null) : null,
    };
  };
  // Como no Instagram: o mais novo primeiro. Futuros (simulação) no topo, do mais distante ao mais próximo; depois os publicados.
  const tiles = [...(future ?? []).map((r) => tile(r, false)).reverse(), ...(past ?? []).map((r) => tile(r, true))];

  return (
    <div className="grid max-w-[85rem] gap-5">
      <PageHeader
        title="Prévia do feed"
        description="Veja como o perfil vai ficar. Itens futuros são uma simulação e podem ser reordenados; publicados não mudam."
        global={false}
      />
      <FeedPreview
        key={account.id}
        slug={slug}
        tz={workspace.default_timezone}
        accounts={list.map((a) => ({ id: a.id, name: a.display_name, platform: a.platform }))}
        accountId={account.id}
        tiles={tiles}
        canEdit={can(role, "editContent")}
        truncated={(future ?? []).length >= FUTURE_LIMIT}
      />
    </div>
  );
}
