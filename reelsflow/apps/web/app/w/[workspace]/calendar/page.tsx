import type { Metadata } from "next";
import { campaignOptionLabels } from "@/lib/labels";
import Link from "next/link";
import { Layers, Plus } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { Temporal } from "temporal-polyfill";
import { can } from "@reelsflow/domain";
import { listJobs, STATUS_GROUPS } from "@/lib/jobs";
import { signThumbs } from "@/lib/media";
import { requireWorkspace } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";
import { CalendarView, type CalendarJob } from "./calendar-view";

export const metadata: Metadata = { title: "Calendário" };

type View = "month" | "week" | "day" | "list";

function range(view: View, anchor: Temporal.PlainDate) {
  if (view === "day") return { start: anchor, days: 1 };
  if (view === "week") return { start: anchor.subtract({ days: anchor.dayOfWeek - 1 }), days: 7 };
  if (view === "list") return { start: anchor, days: 30 };
  const first = anchor.with({ day: 1 });
  return { start: first.subtract({ days: first.dayOfWeek - 1 }), days: 42 };
}

export default async function CalendarPage({
  params,
  searchParams,
}: {
  params: Promise<{ workspace: string }>;
  searchParams: Promise<{ view?: string; date?: string; campaign?: string; account?: string; status?: string; network?: string; format?: string }>;
}) {
  const { workspace: slug } = await params;
  const sp = await searchParams;
  const { workspace, role } = await requireWorkspace(slug);
  const tz = workspace.default_timezone;
  const view: View = (["month", "week", "day", "list"] as const).includes(sp.view as View) ? (sp.view as View) : "month";
  const today = Temporal.Now.plainDateISO(tz);
  let anchor = today;
  try {
    if (sp.date) anchor = Temporal.PlainDate.from(sp.date);
  } catch {
    /* data inválida: hoje */
  }
  const { start, days } = range(view, anchor);
  const startInstant = start.toZonedDateTime({ timeZone: tz }).toInstant().toString();
  const endInstant = start.add({ days }).toZonedDateTime({ timeZone: tz }).toInstant().toString();

  const supabase = await createClient();
  const [{ items: all }, { data: campaigns }, { data: accounts }] = await Promise.all([
    listJobs(workspace.id, {
      statuses: (STATUS_GROUPS[sp.status ?? ""] ?? STATUS_GROUPS.all!).statuses,
      campaign: sp.campaign,
      account: sp.account,
      from: startInstant,
      to: endInstant,
      limit: 1000,
    }),
    supabase.from("campaigns").select("id, name, status, editorial_status").eq("workspace_id", workspace.id).order("name"),
    supabase.from("social_accounts").select("id, display_name, platform").eq("workspace_id", workspace.id).order("display_name"),
  ]);

  // Rede e formato filtrados aqui (a consulta já é limitada ao período; até 1000 itens por tela).
  const network = sp.network && (accounts ?? []).some((a) => a.platform === sp.network) ? sp.network : "";
  const format = sp.format === "image" || sp.format === "video" ? sp.format : "";
  const items = all.filter((j) => (!network || j.platform === network) && (!format || j.mediaKind === format));

  // Miniaturas (até 300 por tela; imagens usam a versão reduzida thumb.jpg). Horário local e caminho da miniatura já vêm de listJobs:
  // antes eram mais 2 consultas em fila (publication_jobs de novo + media_assets).
  const thumbPathByMedia = new Map<string, string>();
  for (const j of items) if (j.mediaAssetId && j.thumbnailPath && thumbPathByMedia.size < 300) thumbPathByMedia.set(j.mediaAssetId, j.thumbnailPath);
  const thumbs = await signThumbs([...new Set(thumbPathByMedia.values())], 3600);
  const thumbByMedia = new Map([...thumbPathByMedia].map(([id, path]) => [id, thumbs.get(path) ?? null]));

  // Estado editorial (planejado/aprovado) só existe enquanto o conteúdo não foi agendado (campanha em rascunho).
  // Quantos conteúdos cada rascunho tem: num lote, aprovar/agendar valem para todos e "remover" tira só um item.
  const draftIds = (campaigns ?? []).filter((c) => c.status === "draft").map((c) => c.id);
  const { data: draftMedia } = draftIds.length
    ? await supabase.from("campaign_media").select("campaign_id").in("campaign_id", draftIds).limit(10000)
    : { data: [] as { campaign_id: string }[] };
  const sizeOf = new Map<string, number>();
  for (const r of draftMedia ?? []) sizeOf.set(r.campaign_id, (sizeOf.get(r.campaign_id) ?? 0) + 1);
  const editorialOf = new Map((campaigns ?? []).filter((c) => c.status === "draft").map((c) => [c.id, c.editorial_status as "planned" | "approved"]));
  const jobs: CalendarJob[] = items.map((j) => {
    const z = Temporal.Instant.from(j.scheduled_at).toZonedDateTimeISO(tz);
    return {
      id: j.id,
      date: z.toPlainDate().toString(),
      time: `${String(z.hour).padStart(2, "0")}:${String(z.minute).padStart(2, "0")}`,
      jobLocalTime: (j.localTime ?? "00:00").slice(0, 5),
      status: j.status,
      media: j.media,
      account: j.account,
      platform: j.platform,
      campaign: j.campaign,
      campaignId: j.campaignId,
      editorial: j.status === "draft" && j.campaignId ? (editorialOf.get(j.campaignId) ?? null) : null,
      thumbUrl: j.mediaAssetId ? (thumbByMedia.get(j.mediaAssetId) ?? null) : null,
      mediaKind: j.mediaKind === "image" ? "image" : "video",
      batchSize: j.campaignId ? (sizeOf.get(j.campaignId) ?? 1) : 1,
    };
  });

  return (
    <div className="grid max-w-page gap-5">
      <PageHeader
        title="Calendário"
        description={`Planeje, aprove e acompanhe tudo o que vai ao ar. Horários em ${tz.replaceAll("_", " ")}.`}
        actions={
          can(role, "editContent") && (
            <>
              <Button asChild variant="outline">
                <Link href={`/w/${slug}/create/batch`}>
                  <Layers aria-hidden /> Planejar em lote
                </Link>
              </Button>
              <Button asChild>
                <Link href={`/w/${slug}/create/quick`}>
                  <Plus aria-hidden /> Nova publicação
                </Link>
              </Button>
            </>
          )
        }
      />
      <CalendarView
        key={`${view}|${anchor}|${sp.campaign}|${sp.account}|${network}|${format}`}
        slug={slug}
        view={view}
        anchor={anchor.toString()}
        today={today.toString()}
        start={start.toString()}
        days={days}
        jobs={jobs}
        campaigns={campaignOptionLabels((campaigns ?? []).map((c) => ({ id: c.id, name: c.name }))).map((c) => ({ id: c.id, name: c.label }))}
        accounts={(accounts ?? []).map((a) => ({ id: a.id, display_name: a.display_name }))}
        networks={[...new Set((accounts ?? []).map((a) => a.platform))]}
        filters={{ campaign: sp.campaign ?? "", account: sp.account ?? "", status: sp.status && STATUS_GROUPS[sp.status] ? sp.status : "", network, format }}
        canEdit={can(role, "editContent")}
        canApprove={can(role, "approveContent")}
        tz={tz}
      />
    </div>
  );
}
