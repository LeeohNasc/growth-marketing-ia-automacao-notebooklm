import "server-only";
import type { AssistantActionKind } from "@reelsflow/domain";
import { saveBatchAction, type BatchInput } from "@/app/w/[workspace]/create/batch/actions";
import { campaignStatusAction, setMediaCaptionAction } from "@/app/w/[workspace]/campaigns/actions";
import { plannedContentAction } from "@/app/w/[workspace]/create/quick/actions";
import { cancelJobsAction, rescheduleJobAction, retryJobsAction, updateJobCaptionAction } from "@/app/w/[workspace]/queue/actions";
import type { AssistantCtx } from "./context";

/**
 * Execução de uma ação JÁ CONFIRMADA (ai_action_claim aceitou: mesma pessoa, mesmo workspace, hash dos parâmetros
 * conferido, papel conferido de novo e, no nível C, a frase de confirmação). Usa SOMENTE os parâmetros gravados no
 * banco no momento da proposta — nada vindo do modelo ou do navegador agora — e reaproveita as mesmas ações de
 * servidor das telas (mesmas validações e permissões). Depois de executar, VERIFICA no banco o estado final e
 * devolve o resultado real (sucesso, parcial ou falha).
 */

export type ActionOutcome = { ok: boolean; message: string; verified: boolean; details?: string[]; link?: string };

type P = Record<string, unknown>;

export async function executeAction(ctx: AssistantCtx, kind: AssistantActionKind, params: P): Promise<ActionOutcome> {
  const slug = ctx.workspace.slug;
  const { supabase } = ctx;
  const wsId = ctx.workspace.id;

  switch (kind) {
    case "create_campaign": {
      const input = params as unknown as BatchInput & { captions?: { media_id: string; caption: string }[] };
      // O slug gravado tem de ser o do workspace autorizado (a proposta não pode apontar para outro).
      if (input.slug !== slug) return { ok: false, verified: false, message: "A proposta não pertence a este workspace." };
      const saved = await saveBatchAction({ ...input, captions: undefined } as BatchInput);
      if (!saved.ok) return { ok: false, verified: false, message: saved.message };
      const details: string[] = [];
      if (input.captions?.length) {
        const { data: cms } = await supabase
          .from("campaign_media")
          .select("id, media_asset_id")
          .eq("workspace_id", wsId)
          .eq("campaign_id", saved.campaignId)
          .in("media_asset_id", input.captions.map((c) => c.media_id));
        let n = 0;
        for (const c of input.captions) {
          const cm = (cms ?? []).find((x) => x.media_asset_id === c.media_id);
          if (!cm) continue;
          const r = await setMediaCaptionAction(slug, saved.campaignId, cm.id, c.caption, "");
          if (r.ok) n++;
        }
        details.push(`Legendas aplicadas: ${n} de ${input.captions.length}.`);
      }
      const { count } = await supabase
        .from("publication_jobs")
        .select("id", { count: "exact", head: true })
        .eq("workspace_id", wsId)
        .eq("campaign_id", saved.campaignId)
        .eq("status", "draft");
      const verified = (count ?? 0) === saved.publications;
      return {
        ok: verified,
        verified,
        message: verified
          ? `Lote criado como PLANEJADO: ${count} publicação(ões) a partir de ${saved.firstDate}${saved.resumed ? " (já existia; nada foi duplicado)" : ""}. Nada foi agendado.`
          : `O lote foi salvo, mas a conferência encontrou ${count ?? 0} de ${saved.publications} publicações. Confira no calendário.`,
        details,
        link: `/w/${slug}/campaigns/${saved.campaignId}`,
      };
    }

    case "update_captions": {
      const items = (params.items as { job_id: string; caption: string }[]) ?? [];
      const fails: string[] = [];
      for (const it of items) {
        const r = await updateJobCaptionAction(slug, it.job_id, it.caption);
        if (!r.ok) fails.push(r.message ?? "falhou");
      }
      const { data } = await supabase.from("publication_jobs").select("id, caption_override").eq("workspace_id", wsId).in("id", items.map((i) => i.job_id));
      const confirmed = items.filter((i) => (data ?? []).some((d) => d.id === i.job_id && (d.caption_override ?? "").trim() === i.caption.trim())).length;
      return {
        ok: confirmed === items.length,
        verified: true,
        message: `Legenda atualizada e conferida em ${confirmed} de ${items.length} publicação(ões).`,
        details: fails.length ? [...new Set(fails)] : undefined,
        link: `/w/${slug}/queue`,
      };
    }

    case "reschedule": {
      const items = (params.items as { job_id: string; date: string; time: string }[]) ?? [];
      const fails: string[] = [];
      for (const it of items) {
        // Sem "force": conflito de espaçamento bloqueia o item em vez de ser atropelado.
        const r = await rescheduleJobAction(slug, it.job_id, it.date, it.time, false);
        if (!r.ok) fails.push(r.message ?? (r.conflict ? "Conflito de horário." : "falhou"));
      }
      const { data } = await supabase.from("publication_jobs").select("id, local_date, local_time").eq("workspace_id", wsId).in("id", items.map((i) => i.job_id));
      const confirmed = items.filter((i) => (data ?? []).some((d) => d.id === i.job_id && d.local_date === i.date && d.local_time.slice(0, 5) === i.time)).length;
      return {
        ok: confirmed === items.length,
        verified: true,
        message: `Reagendamento conferido em ${confirmed} de ${items.length} publicação(ões).`,
        details: fails.length ? [...new Set(fails)] : undefined,
        link: `/w/${slug}/calendar`,
      };
    }

    case "campaign_pause":
    case "campaign_resume":
    case "campaign_archive": {
      const action = kind === "campaign_pause" ? "pause" : kind === "campaign_resume" ? "resume" : "archive";
      const id = String(params.campaign_id);
      const r = await campaignStatusAction(slug, id, action);
      const { data: c } = await supabase.from("campaigns").select("status").eq("workspace_id", wsId).eq("id", id).maybeSingle();
      const expected = { pause: "paused", resume: "active", archive: "archived" }[action];
      const verified = c?.status === expected;
      return {
        ok: r.ok && verified,
        verified,
        message: verified ? `Campanha agora está “${expected}” (conferido no banco).` : (r.message ?? `Não foi possível concluir. Estado atual: ${c?.status ?? "desconhecido"}.`),
        link: `/w/${slug}/campaigns/${id}`,
      };
    }

    case "schedule_campaign": {
      const id = String(params.campaign_id);
      const { data: c0 } = await supabase.from("campaigns").select("editorial_status").eq("workspace_id", wsId).eq("id", id).maybeSingle();
      if (!c0) return { ok: false, verified: false, message: "Conteúdo não encontrado." };
      if (c0.editorial_status !== "approved") {
        const a = await plannedContentAction(slug, id, "approve");
        if (!a.ok) return { ok: false, verified: false, message: a.message };
      }
      const s = await plannedContentAction(slug, id, "schedule");
      const { data: c } = await supabase.from("campaigns").select("status").eq("workspace_id", wsId).eq("id", id).maybeSingle();
      const { count } = await supabase.from("publication_jobs").select("id", { count: "exact", head: true }).eq("workspace_id", wsId).eq("campaign_id", id).eq("status", "scheduled");
      const verified = c?.status === "active" && (count ?? 0) > 0;
      return {
        ok: s.ok && verified,
        verified,
        message: verified
          ? `Agendado: ${count} publicação(ões) com status “agendada” (conferido no banco). Elas vão ao ar nos horários previstos; a confirmação de publicação aparece na Fila.`
          : !s.ok
            ? s.message
            : "O agendamento não pôde ser conferido. Veja o conteúdo no calendário antes de tentar de novo.",
        link: `/w/${slug}/queue`,
      };
    }

    case "retry_jobs": {
      const ids = (params.job_ids as string[]) ?? [];
      const r = await retryJobsAction(slug, ids);
      const { count } = await supabase.from("publication_jobs").select("id", { count: "exact", head: true }).eq("workspace_id", wsId).in("id", ids).eq("status", "scheduled");
      return {
        ok: r.ok && (count ?? 0) > 0,
        verified: true,
        message: `${count ?? 0} de ${ids.length} publicação(ões) agendada(s) para nova tentativa (conferido). O resultado da publicação aparece na Fila — ainda NÃO foi publicado.`,
        details: r.message ? [r.message] : undefined,
        link: `/w/${slug}/queue`,
      };
    }

    case "cancel_jobs": {
      const ids = (params.job_ids as string[]) ?? [];
      const r = await cancelJobsAction(slug, ids);
      const { count } = await supabase.from("publication_jobs").select("id", { count: "exact", head: true }).eq("workspace_id", wsId).in("id", ids).eq("status", "cancelled");
      return {
        ok: r.ok && (count ?? 0) > 0,
        verified: true,
        message: `${count ?? 0} de ${ids.length} publicação(ões) cancelada(s) (conferido no banco).`,
        details: r.message ? [r.message] : undefined,
        link: `/w/${slug}/queue`,
      };
    }
  }
}
