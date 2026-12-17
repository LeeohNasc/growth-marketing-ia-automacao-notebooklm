"use server";
import { revalidatePath } from "next/cache";
import { Temporal } from "temporal-polyfill";
import { can, extraHashtags, normalizeHashtags } from "@reelsflow/domain";
import { planCampaign } from "@/lib/planning";
import { requireWorkspace } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";
import { campaignStatusAction } from "../../campaigns/actions";

/** Antecedência mínima: bem acima da trava de edição do banco (2 min) e do ciclo do worker. */
const MIN_LEAD_MIN = 10;
const MAX_AHEAD_DAYS = 365;
import { QUICK_PREFIX } from "@/lib/labels";

/** Limite de perfis por publicação (um alvo de campanha por perfil). */
const MAX_ACCOUNTS = 20;

export type QuickInput = {
  slug: string;
  mediaId: string;
  /** Um ou mais perfis conectados (cada um vira uma publicação na fila). */
  accountIds: string[];
  date: string;
  time: string;
  /** Fuso desta publicação (IANA). Vazio = fuso do workspace. */
  timezone?: string;
  caption: string;
  hashtags: string;
  /** "schedule" agenda já; "plan" salva como planejado (rascunho que nunca entra na fila até ser aprovado e agendado). */
  mode?: "schedule" | "plan";
  /** Edição pelo Composer: publicação de origem (planejada ou agendada), substituída depois que a nova é gravada. */
  replaceJobId?: string;
  /** Confirmação explícita para agendar em perfil pausado ou sem autorização (a publicação fica parada até a conta voltar). */
  acceptBlocked?: boolean;
};
export type QuickResult =
  | { ok: true; jobId: string; jobIds: string[]; campaignId: string; scheduledAt: string; planned?: boolean; note?: "already_scheduled" | "resumed"; replaced?: boolean }
  | { ok: false; message: string; field?: "media" | "account" | "when" | "caption"; retry?: boolean };

/**
 * Publicação Rápida = uma campanha de 1 vídeo, 1 conta e 1 horário, montada com as MESMAS peças das
 * campanhas (insert com RLS, planCampaign → RPC, campaignStatusAction → set_campaign_status). Por isso
 * valem as regras de sempre: permissão de editor, compatibilidade, trava perto do horário, chave de
 * idempotência por publicação na Zernio e índices contra duplicata.
 *
 * Falha entre criar e ativar: a campanha fica em rascunho; repetir o pedido RETOMA esse rascunho (não
 * cria outro). Pedido repetido depois de agendado: devolve a publicação existente (nada é duplicado).
 */
export async function quickScheduleAction(input: QuickInput): Promise<QuickResult> {
  const { workspace, role } = await requireWorkspace(input.slug);
  if (!can(role, "editContent")) return { ok: false, message: "Seu papel neste workspace é somente leitura." };
  // Política V4.1: quem não aprova conteúdo só planeja; agendar direto exige administrador.
  if (input.mode !== "plan" && !can(role, "approveContent")) {
    return { ok: false, message: "Seu papel pode planejar conteúdo; um administrador aprova e agenda." };
  }
  let original: { id: string } | null = null;
  if (input.replaceJobId) {
    const supabase = await createClient();
    const { data: j } = await supabase.from("publication_jobs").select("id, status, scheduled_at").eq("id", input.replaceJobId).eq("workspace_id", workspace.id).maybeSingle();
    if (!j || !["draft", "scheduled"].includes(j.status)) return { ok: false, message: "A publicação de origem não pode mais ser editada (já saiu, foi concluída ou cancelada)." };
    if (Date.parse(j.scheduled_at) < Date.now() + 2 * 60_000) return { ok: false, message: "A publicação de origem está perto demais do horário para ser editada." };
    original = { id: j.id };
  }
  const r = await quickScheduleInner(input);
  // Substitui a original só depois que a nova foi gravada; se o resultado é a própria original (nada mudou), mantém.
  if (r.ok && original && !r.jobIds.includes(original.id)) {
    const supabase = await createClient();
    const { data: n, error } = await supabase.rpc("cancel_jobs", { p_ids: [original.id] });
    revalidatePath(`/w/${input.slug}/calendar`);
    return { ...r, replaced: !error && (n ?? 0) > 0 };
  }
  return r;
}

async function quickScheduleInner(input: QuickInput): Promise<QuickResult> {
  const { workspace, user } = await requireWorkspace(input.slug);
  const supabase = await createClient();
  const mode = input.mode === "plan" ? "plan" : "schedule";
  const accountIds = [...new Set(input.accountIds ?? [])];
  if (accountIds.length === 0) return { ok: false, field: "account", message: "Escolha pelo menos um perfil." };
  if (accountIds.length > MAX_ACCOUNTS) return { ok: false, field: "account", message: `Escolha até ${MAX_ACCOUNTS} perfis por publicação.` };
  const tz = input.timezone?.trim() || workspace.default_timezone;
  try {
    Temporal.Now.zonedDateTimeISO(tz);
  } catch {
    return { ok: false, field: "when", message: "Fuso horário inválido." };
  }

  // 1. quando (no fuso escolhido)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(input.time)) {
    return { ok: false, field: "when", message: "Escolha a data e o horário." };
  }
  const local = Temporal.PlainDateTime.from(`${input.date}T${input.time}`);
  const zoned = local.toZonedDateTime(tz);
  if (!zoned.toPlainDateTime().equals(local)) return { ok: false, field: "when", message: "Esse horário não existe neste fuso (mudança de horário). Escolha outro." };
  const at = zoned.toInstant();
  const now = Temporal.Now.instant();
  if (Temporal.Instant.compare(at, now.add({ minutes: MIN_LEAD_MIN })) < 0) {
    return { ok: false, field: "when", message: `Escolha um horário a pelo menos ${MIN_LEAD_MIN} minutos de agora.` };
  }
  if (Temporal.Instant.compare(at, now.add({ hours: 24 * MAX_AHEAD_DAYS })) > 0) return { ok: false, field: "when", message: "Escolha uma data dentro dos próximos 12 meses." };

  // 2. vídeo e contas (do próprio workspace; RLS também barra)
  const [{ data: media }, { data: accs }] = await Promise.all([
    supabase.from("media_assets").select("id, name, status, deleted_at, kind").eq("id", input.mediaId).eq("workspace_id", workspace.id).maybeSingle(),
    supabase.from("social_accounts").select("id, status, paused").in("id", accountIds).eq("workspace_id", workspace.id),
  ]);
  if (!media || media.deleted_at || media.kind === "audio") return { ok: false, field: "media", message: "Escolha um vídeo da Biblioteca." };
  if (media.status !== "ready") return { ok: false, field: "media", message: "Este vídeo ainda está sendo analisado. Aguarde ficar pronto." };
  if ((accs ?? []).length !== accountIds.length || (accs ?? []).some((a) => a.status === "disconnected")) {
    return { ok: false, field: "account", message: "Escolha apenas perfis conectados." };
  }
  if (mode === "schedule" && !input.acceptBlocked && (accs ?? []).some((a) => a.paused || a.status !== "active")) {
    return { ok: false, field: "account", message: "Há perfil pausado ou sem autorização na seleção. Remova-o ou confirme que a publicação pode ficar parada até a conta voltar." };
  }
  const sameSet = (ids: string[]) => ids.length === accountIds.length && accountIds.every((a) => ids.includes(a));

  const caption = input.caption.trim().slice(0, 2200);
  const tags = extraHashtags(caption, normalizeHashtags(input.hashtags));

  // 3. já agendado exatamente assim em TODOS os perfis? (pedido repetido / clique duplo depois do sucesso)
  if (mode === "schedule") {
    const { data: same } = await supabase
      .from("publication_jobs")
      .select("id, campaign_id, status, scheduled_at, social_account_id")
      .eq("workspace_id", workspace.id)
      .eq("media_asset_id", media.id)
      .in("social_account_id", accountIds)
      .eq("scheduled_at", at.toString())
      .not("status", "in", "(cancelled,draft)");
    const done = same ?? [];
    if (done.length && sameSet([...new Set(done.map((j) => j.social_account_id ?? ""))])) {
      return { ok: true, jobId: done[0]!.id, jobIds: done.map((j) => j.id), campaignId: done[0]!.campaign_id!, scheduledAt: done[0]!.scheduled_at, note: "already_scheduled" };
    }
    if (done.length) return { ok: false, field: "account", message: "Parte desses perfis já tem este vídeo agendado neste horário. Desmarque-os para não duplicar." };
  }

  // 4. retoma um rascunho desta mesma publicação rápida (falha anterior entre criar e ativar), com os mesmos
  //    perfis, o mesmo fuso e o mesmo estado editorial: planejado só é retomado ao planejar de novo.
  let campaignId: string | null = null;
  let resumed = false;
  {
    const { data: drafts } = await supabase
      .from("campaigns")
      .select("id")
      .eq("workspace_id", workspace.id)
      .eq("created_by", user.id)
      .eq("status", "draft")
      .eq("editorial_status", mode === "plan" ? "planned" : "approved")
      .eq("timezone", tz)
      .like("name", `${QUICK_PREFIX}%`)
      .eq("start_date", input.date)
      .eq("end_date", input.date)
      .contains("times", [input.time]);
    const ids = (drafts ?? []).map((d) => d.id);
    const [{ data: dTargets }, { data: dMedia }] = ids.length
      ? await Promise.all([
          supabase.from("campaign_targets").select("campaign_id, social_account_id").in("campaign_id", ids),
          supabase.from("campaign_media").select("id, campaign_id, media_asset_id").in("campaign_id", ids).eq("media_asset_id", media.id),
        ])
      : [{ data: [] as { campaign_id: string; social_account_id: string }[] }, { data: [] as { id: string; campaign_id: string; media_asset_id: string }[] }];
    const cm = (dMedia ?? []).find((m) => sameSet((dTargets ?? []).filter((t) => t.campaign_id === m.campaign_id).map((t) => t.social_account_id)));
    if (cm) {
      campaignId = cm.campaign_id;
      resumed = true;
      await supabase.from("campaign_media").update({ caption_override: caption || null, hashtags_override: tags.length ? tags : null }).eq("id", cm.id);
    }
  }

  // 5. cria a campanha de 1 item (mesmas tabelas e permissões do assistente de campanhas)
  if (!campaignId) {
    const label = `${local.day.toString().padStart(2, "0")}/${local.month.toString().padStart(2, "0")} ${input.time}`;
    const { data: c, error } = await supabase
      .from("campaigns")
      .insert({
        workspace_id: workspace.id,
        created_by: user.id,
        name: `${QUICK_PREFIX} · ${media.name}`.slice(0, 100) + ` · ${label}`,
        mode: "mirrored",
        timezone: tz,
        weekdays: [local.dayOfWeek],
        times: [input.time],
        start_date: input.date,
        end_date: input.date,
        order_strategy: "upload",
        max_lateness_minutes: 120,
        caption: null,
        hashtags: [],
        editorial_status: mode === "plan" ? "planned" : "approved",
      })
      .select("id")
      .single();
    if (error || !c) return { ok: false, message: "Não foi possível preparar o agendamento (permissão de editor necessária)." };
    campaignId = c.id;
    const { error: tErr } = await supabase
      .from("campaign_targets")
      .insert(accountIds.map((id) => ({ campaign_id: c.id, workspace_id: workspace.id, social_account_id: id, offset_minutes: 0 })));
    const { error: mErr } = tErr
      ? { error: tErr }
      : await supabase.from("campaign_media").insert({ campaign_id: c.id, workspace_id: workspace.id, media_asset_id: media.id, position: 0, caption_override: caption || null, hashtags_override: tags.length ? tags : null });
    if (tErr || mErr) {
      // sem permissão de excluir campanhas: o rascunho incompleto é arquivado (não gera publicação)
      await supabase.rpc("set_campaign_status", { p_campaign: c.id, p_action: "archive" });
      return { ok: false, message: "Não foi possível preparar o agendamento. Tente de novo." };
    }
  }

  // 6. planeja e confere: exatamente 1 publicação por perfil, no horário pedido
  try {
    await planCampaign(supabase, campaignId, "replace");
  } catch {
    return { ok: false, retry: true, message: "Não foi possível montar o horário. Tente de novo; nada será duplicado." };
  }
  const { data: planned } = await supabase.from("publication_jobs").select("id, scheduled_at, status, social_account_id").eq("campaign_id", campaignId).neq("status", "cancelled");
  // Incompatível: o rascunho montado acima é arquivado (cancela o que foi planejado). Antes ficava uma campanha
  // em rascunho com publicação parcial, que aparecia no calendário e não era retomada ao trocar os perfis.
  const discard = () => supabase.rpc("set_campaign_status", { p_campaign: campaignId, p_action: "archive" });
  if (!planned?.length) {
    await discard();
    return { ok: false, field: "media", message: "Este conteúdo não é compatível com os perfis escolhidos (formato, duração ou tamanho)." };
  }
  if (planned.length !== accountIds.length) {
    const missing = accountIds.length - planned.length;
    await discard();
    return { ok: false, field: "account", message: `Este conteúdo não é compatível com ${missing} ${missing === 1 ? "dos perfis escolhidos" : "dos perfis escolhidos"}. Desmarque ${missing === 1 ? "esse perfil" : "esses perfis"} e tente de novo.` };
  }
  if (planned.some((j) => Date.parse(j.scheduled_at) !== at.epochMilliseconds)) {
    return { ok: false, retry: true, message: "O horário calculado não confere com o escolhido. Nada foi agendado; tente de novo." };
  }

  // 6b. planejado: fica em rascunho (o banco impede ativar antes da aprovação)
  if (mode === "plan") {
    revalidatePath(`/w/${input.slug}/calendar`);
    return { ok: true, planned: true, jobId: planned[0]!.id, jobIds: planned.map((j) => j.id), campaignId, scheduledAt: planned[0]!.scheduled_at, note: resumed ? "resumed" : undefined };
  }

  // 7. ativa com a ação de sempre (recalcula e ativa; o banco aplica as travas de horário)
  const act = await campaignStatusAction(input.slug, campaignId, "activate");
  if (!act.ok) return { ok: false, retry: true, message: `Preparado, mas não agendado: ${act.message ?? "tente de novo"}. Repetir não duplica nada.` };
  const { data: jobs } = await supabase.from("publication_jobs").select("id, scheduled_at, status").eq("campaign_id", campaignId).neq("status", "cancelled");
  const job = jobs?.[0];
  if (!job || jobs!.some((j) => j.status !== "scheduled")) return { ok: false, retry: true, message: "A publicação não ficou agendada. Confira na Lista antes de tentar de novo." };

  revalidatePath(`/w/${input.slug}/calendar`);
  revalidatePath(`/w/${input.slug}/queue`);
  revalidatePath(`/w/${input.slug}/overview`);
  return { ok: true, jobId: job.id, jobIds: jobs!.map((j) => j.id), campaignId, scheduledAt: job.scheduled_at, note: resumed ? "resumed" : undefined };
}

export type PlanAction = "approve" | "unapprove" | "schedule" | "cancel";
export type PlanResult = { ok: true } | { ok: false; message: string };

/**
 * Ações sobre um conteúdo planejado (campanha em rascunho com estado editorial). Aprovar exige administrador
 * (o banco confere); agendar usa a ativação de sempre (recalcula horários e aplica as travas); cancelar arquiva.
 */
export async function plannedContentAction(slug: string, campaignId: string, action: PlanAction): Promise<PlanResult> {
  const { workspace, role } = await requireWorkspace(slug);
  if (!can(role, "editContent")) return { ok: false, message: "Seu papel neste workspace é somente leitura." };
  const supabase = await createClient();
  const { data: c } = await supabase.from("campaigns").select("id, status, editorial_status").eq("id", campaignId).eq("workspace_id", workspace.id).maybeSingle();
  if (!c) return { ok: false, message: "Conteúdo não encontrado." };
  if (c.status !== "draft") return { ok: false, message: "Este conteúdo já foi agendado ou encerrado." };
  let result: PlanResult = { ok: true };
  if (action === "approve" || action === "unapprove") {
    if (action === "approve" && !can(role, "approveContent")) return { ok: false, message: "Só administradores aprovam conteúdo." };
    const { error } = await supabase.from("campaigns").update({ editorial_status: action === "approve" ? "approved" : "planned" }).eq("id", campaignId);
    if (error) result = { ok: false, message: error.code === "42501" ? "Só administradores aprovam conteúdo." : "Não foi possível mudar o estado." };
  } else if (action === "schedule") {
    if (!can(role, "approveContent")) return { ok: false, message: "Só administradores agendam. O conteúdo continua planejado." };
    if (c.editorial_status !== "approved") return { ok: false, message: "Aprove o conteúdo antes de agendar." };
    // Sem replanejar: os horários aprovados (prévia do lote, ajustes no calendário/feed) são mantidos exatamente.
    // O banco manda para revisão o que já tiver passado do horário (set_campaign_status), nunca publica atrasado.
    const { count } = await supabase.from("publication_jobs").select("id", { count: "exact", head: true }).eq("campaign_id", campaignId).eq("status", "draft");
    if (!count) return { ok: false, message: "Este conteúdo não tem publicações para agendar." };
    const { error } = await supabase.rpc("set_campaign_status", { p_campaign: campaignId, p_action: "activate" });
    if (error) result = { ok: false, message: /quota|limit/i.test(error.message) ? "O limite de publicações do plano foi atingido." : "Não foi possível agendar." };
  } else {
    const r = await campaignStatusAction(slug, campaignId, "archive");
    if (!r.ok) result = { ok: false, message: r.message ?? "Não foi possível cancelar." };
  }
  revalidatePath(`/w/${slug}/calendar`);
  revalidatePath(`/w/${slug}/queue`);
  return result;
}
