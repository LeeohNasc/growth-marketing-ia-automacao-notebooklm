import type { Metadata } from "next";
import { campaignOptionLabels } from "@/lib/labels";
import Link from "next/link";
import { Plus } from "lucide-react";
import { can } from "@reelsflow/domain";
import { PageHeader } from "@/components/page-header";
import { QueuePauseButton } from "@/components/publications/queue-pause-button";
import { Button } from "@/components/ui/button";
import { STATUS_GROUPS, listJobs } from "@/lib/jobs";
import { signThumbs } from "@/lib/media";
import { requireWorkspace } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";
import { QueueView } from "./queue-view";

export const metadata: Metadata = { title: "Publicações" };

const PAGE = 50;

/** Ordem das abas de situação (protótipo): o que precisa de ação primeiro, "Todas" por último. Padrão continua "Todas". */
const GROUP_ORDER = ["problems", "upcoming", "planned", "active", "published", "cancelled", "all"] as const;
const GROUP_LABEL: Record<string, string> = { problems: "Precisa de ação", planned: "Planejadas", all: "Todas, exceto canceladas" };

export default async function QueuePage({
  params,
  searchParams,
}: {
  params: Promise<{ workspace: string }>;
  searchParams: Promise<{ group?: string; campaign?: string; account?: string; page?: string }>;
}) {
  const { workspace: slug } = await params;
  const sp = await searchParams;
  const { workspace, role } = await requireWorkspace(slug);
  const group = sp.group && STATUS_GROUPS[sp.group] ? sp.group : "all";
  const page = Math.max(1, Number(sp.page) || 1);
  const supabase = await createClient();
  // Contagem por aba com os mesmos filtros de campanha/conta da lista (só leitura; RLS se aplica).
  const countFor = (statuses: (typeof STATUS_GROUPS)[string]["statuses"]) => {
    let q = supabase.from("publication_jobs").select("id", { count: "exact", head: true }).eq("workspace_id", workspace.id).in("status", statuses);
    if (sp.campaign) q = q.eq("campaign_id", sp.campaign);
    if (sp.account) q = q.eq("social_account_id", sp.account);
    return q;
  };
  const [{ items, total }, { data: campaigns }, { data: accounts }, counts] = await Promise.all([
    listJobs(workspace.id, {
      statuses: STATUS_GROUPS[group]!.statuses,
      campaign: sp.campaign,
      account: sp.account,
      order: group === "published" || group === "cancelled" ? "desc" : "asc",
      limit: PAGE,
      offset: (page - 1) * PAGE,
    }),
    supabase.from("campaigns").select("id, name").eq("workspace_id", workspace.id).order("name"),
    supabase.from("social_accounts").select("id, display_name").eq("workspace_id", workspace.id).order("display_name"),
    Promise.all(GROUP_ORDER.map((k) => countFor(STATUS_GROUPS[k]!.statuses).then((r) => [k, r.count ?? null] as const))),
  ]);
  const thumbs = await signThumbs(items.map((j) => j.thumbnailPath).filter((x): x is string => !!x), 3600);
  const count = Object.fromEntries(counts);
  const canEdit = can(role, "editContent");
  const canAdmin = can(role, "editWorkspaceSettings");

  return (
    <div className="grid max-w-page gap-6">
      <PageHeader
        title="Publicações"
        description="Tudo o que foi, está indo ou vai ao ar, em um só lugar. Clique no horário ou em Detalhes para ver o histórico e reagendar."
        actions={
          (canAdmin || canEdit) && (
            <>
              {canAdmin && <QueuePauseButton slug={slug} paused={workspace.queue_paused} />}
              {canEdit && (
                <Button asChild>
                  <Link href={`/w/${slug}/create/quick`}>
                    <Plus aria-hidden /> Nova publicação
                  </Link>
                </Button>
              )}
            </>
          )
        }
      />
      <QueueView
        key={`${group}|${sp.campaign}|${sp.account}|${page}`}
        slug={slug}
        items={items}
        thumbs={Object.fromEntries(thumbs)}
        total={total}
        page={page}
        pageSize={PAGE}
        groups={GROUP_ORDER.map((key) => ({ key, label: GROUP_LABEL[key] ?? STATUS_GROUPS[key]!.label, count: count[key] ?? null }))}
        filters={{ group, campaign: sp.campaign ?? "", account: sp.account ?? "" }}
        campaigns={campaignOptionLabels(campaigns ?? []).map((c) => ({ id: c.id, name: c.label }))}
        accounts={accounts ?? []}
        canEdit={canEdit}
        queuePaused={workspace.queue_paused}
        tz={workspace.default_timezone}
      />
    </div>
  );
}
