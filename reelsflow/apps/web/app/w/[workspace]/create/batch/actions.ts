"use server";
import { revalidatePath } from "next/cache";
import { Temporal } from "temporal-polyfill";
import {
  BATCH_PERIODS,
  batchEndDate,
  buildBatchPlan,
  can,
  type BatchSpread,
  type Compatibility,
  type PlanMedia,
  type PlanTarget,
  type SocialPlatform,
} from "@reelsflow/domain";
import { requireWorkspace } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";

export type BatchInput = {
  slug: string;
  /** Chave de idempotência do pedido (mesmos dados = mesma chave): repetir não duplica. */
  requestId: string;
  name: string;
  mediaIds: string[];
  order: "manual" | "newest" | "oldest";
  accountIds: string[];
  startDate: string;
  days: number;
  weekdays: number[];
  times: string[];
  timezone: string;
  spread: BatchSpread;
};

export type BatchPreviewItem = {
  mediaId: string;
  name: string;
  localDate: string;
  localTime: string;
  scheduledAt: string;
  dstAdjusted: boolean;
  accountIds: string[];
  /** Perfis em que já existe publicação perto deste horário (respeitando o intervalo mínimo do perfil). */
  conflicts: string[];
};
export type BatchPreview = {
  ok: true;
  items: BatchPreviewItem[];
  publications: number;
  capacity: number;
  endDate: string;
  skipped: { mediaId: string; name: string; accountId: string; reason: "incompatible" | "no_slot" }[];
};
export type BatchError = { ok: false; message: string; field?: "media" | "accounts" | "period" | "times" };
export type BatchSaved = { ok: true; campaignId: string; publications: number; firstDate: string; resumed: boolean };

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const MAX_MEDIA = 200;
const MAX_ACCOUNTS = 20;

/** Validação + dados do plano (as mesmas regras na prévia e ao salvar). */
async function prepare(input: BatchInput) {
  const { workspace, role } = await requireWorkspace(input.slug);
  if (!can(role, "editContent")) return { error: { ok: false, message: "Seu papel neste workspace é somente leitura." } as BatchError };
  const mediaIds = [...new Set(input.mediaIds ?? [])];
  const accountIds = [...new Set(input.accountIds ?? [])];
  if (!mediaIds.length) return { error: { ok: false, field: "media", message: "Escolha pelo menos um conteúdo." } as BatchError };
  if (mediaIds.length > MAX_MEDIA) return { error: { ok: false, field: "media", message: `Até ${MAX_MEDIA} conteúdos por lote.` } as BatchError };
  if (!accountIds.length) return { error: { ok: false, field: "accounts", message: "Escolha pelo menos um perfil." } as BatchError };
  if (accountIds.length > MAX_ACCOUNTS) return { error: { ok: false, field: "accounts", message: `Até ${MAX_ACCOUNTS} perfis por lote.` } as BatchError };
  if (!(BATCH_PERIODS as readonly number[]).includes(input.days)) return { error: { ok: false, field: "period", message: "Período inválido." } as BatchError };
  const weekdays = [...new Set(input.weekdays)].filter((d) => Number.isInteger(d) && d >= 1 && d <= 7).sort();
  const times = [...new Set(input.times.map((t) => t.trim()))].filter((t) => TIME_RE.test(t)).sort();
  if (!weekdays.length) return { error: { ok: false, field: "period", message: "Escolha pelo menos um dia da semana." } as BatchError };
  if (!times.length || times.length > 6) return { error: { ok: false, field: "times", message: "Defina de 1 a 6 horários por dia." } as BatchError };
  const tz = input.timezone?.trim() || workspace.default_timezone;
  let today: Temporal.PlainDate;
  try {
    today = Temporal.Now.zonedDateTimeISO(tz).toPlainDate();
  } catch {
    return { error: { ok: false, field: "period", message: "Fuso horário inválido." } as BatchError };
  }
  let start: Temporal.PlainDate;
  try {
    start = Temporal.PlainDate.from(input.startDate, { overflow: "reject" });
  } catch {
    return { error: { ok: false, field: "period", message: "Data inicial inválida." } as BatchError };
  }
  if (Temporal.PlainDate.compare(start, today) < 0) return { error: { ok: false, field: "period", message: "A data inicial não pode estar no passado." } as BatchError };
  if (Temporal.PlainDate.compare(start, today.add({ days: 365 })) > 0) return { error: { ok: false, field: "period", message: "Planeje no máximo um ano à frente." } as BatchError };

  const supabase = await createClient();
  const [{ data: media }, { data: accounts }] = await Promise.all([
    supabase.from("media_assets").select("id, name, status, deleted_at, kind, compatibility, created_at").in("id", mediaIds).eq("workspace_id", workspace.id),
    supabase.from("social_accounts").select("id, platform, provider, status, display_name, min_spacing_minutes").in("id", accountIds).eq("workspace_id", workspace.id),
  ]);
  const usable = (media ?? []).filter((m) => m.status === "ready" && !m.deleted_at && (m.kind === "video" || m.kind === "image"));
  if (usable.length !== mediaIds.length) return { error: { ok: false, field: "media", message: "Algum conteúdo não está pronto ou não existe mais. Atualize a página." } as BatchError };
  if ((accounts ?? []).length !== accountIds.length || (accounts ?? []).some((a) => a.status === "disconnected")) {
    return { error: { ok: false, field: "accounts", message: "Escolha apenas perfis conectados." } as BatchError };
  }
  const byId = new Map(usable.map((m) => [m.id, m]));
  const ordered =
    input.order === "manual"
      ? mediaIds.map((id) => byId.get(id)!)
      : [...usable].sort((a, b) => (input.order === "newest" ? -1 : 1) * a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id));
  const endDate = batchEndDate(start.toString(), input.days);
  return {
    workspace,
    supabase,
    tz,
    weekdays,
    times,
    start: start.toString(),
    endDate,
    ordered,
    accounts: accountIds.map((id) => (accounts ?? []).find((a) => a.id === id)!),
  };
}

type Prepared = Exclude<Awaited<ReturnType<typeof prepare>>, { error: BatchError }>;

function plan(p: Prepared, spread: BatchSpread, ids: { campaignMedia: Map<string, string>; target: Map<string, string> } | null) {
  const media: PlanMedia[] = p.ordered.map((m) => ({
    campaignMediaId: ids?.campaignMedia.get(m.id) ?? m.id,
    mediaId: m.id,
    name: m.name,
    compatibility: m.compatibility as Compatibility,
  }));
  const targets: PlanTarget[] = p.accounts.map((a) => ({
    targetId: ids?.target.get(a.id) ?? a.id,
    accountId: a.id,
    platform: a.platform as SocialPlatform,
    provider: (a.provider as "native" | "zernio") ?? "native",
    offsetMinutes: 0,
  }));
  return buildBatchPlan({
    rule: { timezone: p.tz, weekdays: p.weekdays, times: p.times, startDate: p.start, endDate: p.endDate },
    media,
    targets,
    spread,
    // mesma folga do agendamento: nada a menos de 10 minutos
    notBefore: new Date(Date.now() + 10 * 60_000),
  });
}

/** Prévia: calcula a distribuição sem gravar nada. */
export async function previewBatchAction(input: BatchInput): Promise<BatchPreview | BatchError> {
  const p = await prepare(input);
  if ("error" in p) return p.error!;
  const r = plan(p, input.spread, null);
  if (!r.jobs.length) return { ok: false, field: "period", message: "Nenhum horário disponível no período para esses perfis. Amplie o período, os dias ou os horários." };

  // Conflitos com o que já existe nesses perfis (qualquer situação ativa), pelo intervalo mínimo de cada perfil.
  const from = r.jobs.reduce((a, j) => (j.scheduledAt < a ? j.scheduledAt : a), r.jobs[0]!.scheduledAt);
  const to = r.jobs.reduce((a, j) => (j.scheduledAt > a ? j.scheduledAt : a), r.jobs[0]!.scheduledAt);
  const pad = 24 * 3600_000;
  const { data: existing } = await p.supabase
    .from("publication_jobs")
    .select("social_account_id, scheduled_at")
    .eq("workspace_id", p.workspace.id)
    .in("social_account_id", p.accounts.map((a) => a.id))
    .not("status", "in", "(cancelled,failed_permanent)")
    .gte("scheduled_at", new Date(Date.parse(from) - pad).toISOString())
    .lte("scheduled_at", new Date(Date.parse(to) + pad).toISOString())
    .limit(5000);
  const spacing = new Map(p.accounts.map((a) => [a.id, Math.max(1, a.min_spacing_minutes ?? 0) * 60_000]));

  const byMedia = new Map<string, BatchPreviewItem>();
  for (const j of r.jobs) {
    const item = byMedia.get(j.mediaId) ?? {
      mediaId: j.mediaId,
      name: p.ordered.find((m) => m.id === j.mediaId)!.name,
      localDate: j.localDate,
      localTime: j.localTime,
      scheduledAt: j.scheduledAt,
      dstAdjusted: j.dstAdjusted,
      accountIds: [],
      conflicts: [],
    };
    item.accountIds.push(j.accountId);
    const near = (existing ?? []).some((e) => e.social_account_id === j.accountId && Math.abs(Date.parse(e.scheduled_at) - Date.parse(j.scheduledAt)) < spacing.get(j.accountId)!);
    if (near) item.conflicts.push(j.accountId);
    byMedia.set(j.mediaId, item);
  }
  return {
    ok: true,
    items: [...byMedia.values()],
    publications: r.jobs.length,
    capacity: r.capacity,
    endDate: p.endDate,
    skipped: r.skipped.map((s) => ({ mediaId: s.mediaId, name: s.name, accountId: s.targetId, reason: s.reason })),
  };
}

/**
 * Salva o lote como PLANEJADO (rascunho): nada entra na fila até um administrador aprovar e alguém agendar.
 * Idempotente: a campanha é criada pelo banco com a chave do pedido; repetir devolve o mesmo lote.
 */
export async function saveBatchAction(input: BatchInput): Promise<BatchSaved | BatchError> {
  const p = await prepare(input);
  if ("error" in p) return p.error!;
  if (!/^[0-9a-f-]{36}$/i.test(input.requestId)) return { ok: false, message: "Pedido inválido. Atualize a página." };
  const name = (input.name?.trim() || `Lote · ${p.ordered.length} conteúdos · ${p.start.split("-").reverse().join("/")}`).slice(0, 120);

  const { data: created, error } = await p.supabase.rpc("create_planned_batch", {
    p_workspace: p.workspace.id,
    p_request: input.requestId,
    p_name: name,
    p_timezone: p.tz,
    p_weekdays: p.weekdays,
    p_times: p.times,
    p_start: p.start,
    p_end: p.endDate,
    p_accounts: p.accounts.map((a) => a.id),
    p_media: p.ordered.map((m) => m.id),
    p_order: "manual",
  });
  const row = created?.[0];
  if (error || !row) return { ok: false, message: error?.code === "42501" ? "Sem permissão para algum perfil ou conteúdo." : "Não foi possível salvar o lote. Tente de novo; nada será duplicado." };
  const campaignId = row.campaign_id;

  // Pedido repetido de um lote já calculado: não recalcula (preserva ajustes feitos depois no calendário).
  const { data: current } = await p.supabase.from("publication_jobs").select("id, scheduled_at, local_date").eq("campaign_id", campaignId).neq("status", "cancelled").order("scheduled_at");
  if (!row.created && current?.length) {
    return { ok: true, campaignId, publications: current.length, firstDate: current[0]!.local_date, resumed: true };
  }

  const [{ data: cms }, { data: targets }] = await Promise.all([
    p.supabase.from("campaign_media").select("id, media_asset_id").eq("campaign_id", campaignId),
    p.supabase.from("campaign_targets").select("id, social_account_id").eq("campaign_id", campaignId),
  ]);
  const r = plan(p, input.spread, {
    campaignMedia: new Map((cms ?? []).map((c) => [c.media_asset_id, c.id])),
    target: new Map((targets ?? []).map((t) => [t.social_account_id, t.id])),
  });
  if (!r.jobs.length) {
    await p.supabase.rpc("set_campaign_status", { p_campaign: campaignId, p_action: "archive" });
    return { ok: false, field: "period", message: "Nenhum horário disponível no período. Nada foi salvo." };
  }
  const { error: saveError } = await p.supabase.rpc("save_campaign_plan", {
    p_campaign: campaignId,
    p_jobs: r.jobs.map((j) => ({
      campaign_media_id: j.campaignMediaId,
      target_id: j.targetId,
      scheduled_at: j.scheduledAt,
      local_date: j.localDate,
      local_time: j.localTime,
      timezone: j.timezone,
      dst_adjusted: j.dstAdjusted,
      post_group_key: j.postGroupKey,
    })),
    p_replace: true,
  });
  if (saveError) return { ok: false, message: "O lote foi criado, mas os horários não foram gravados. Tente de novo; nada será duplicado." };
  const { count } = await p.supabase.from("publication_jobs").select("id", { count: "exact", head: true }).eq("campaign_id", campaignId).eq("status", "draft");
  if (count !== r.jobs.length) return { ok: false, message: "A quantidade gravada não confere com a prévia. Confira o lote no calendário antes de tentar de novo." };

  revalidatePath(`/w/${input.slug}/calendar`);
  return { ok: true, campaignId, publications: r.jobs.length, firstDate: r.jobs[0]!.localDate, resumed: !row.created };
}
