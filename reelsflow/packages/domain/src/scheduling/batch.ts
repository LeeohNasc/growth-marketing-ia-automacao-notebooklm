import { Temporal } from "temporal-polyfill";
import { isCompatible, type PlanMedia, type PlanTarget, type SkippedItem } from "./plan";
import { generateSlots, type ScheduleRule, type Slot } from "./schedule";

/** Períodos oferecidos no planejamento em lote (dias corridos, contando o dia inicial). */
export const BATCH_PERIODS = [7, 15, 30, 60, 90] as const;
export type BatchSpread = "even" | "sequential";

export type BatchJob = {
  campaignMediaId: string;
  mediaId: string;
  targetId: string;
  accountId: string;
  localDate: string;
  localTime: string;
  timezone: string;
  scheduledAt: string;
  dstAdjusted: boolean;
  /** Mesmo conteúdo em vários perfis = mesmo grupo. */
  postGroupKey: string;
};
export type BatchPlan = { jobs: BatchJob[]; skipped: SkippedItem[]; capacity: number; slotsUsed: Slot[] };

/** Último dia do período (inclusive): 7 dias a partir de 01/12 terminam em 07/12. */
export function batchEndDate(startDate: string, days: number): string {
  return Temporal.PlainDate.from(startDate).add({ days: Math.max(1, days) - 1 }).toString();
}

/**
 * Escolhe os horários do lote dentro do período. Função pura e determinística.
 * - "sequential": um conteúdo por horário, a partir do primeiro (o resto do período fica livre);
 * - "even": espalha os conteúdos por todo o período (k-ésimo conteúdo no horário ⌊k·S/N⌋).
 * Usa o mesmo gerador de horários das campanhas (fuso, dias da semana e horário de verão).
 */
export function pickBatchSlots(rule: ScheduleRule & { endDate: string }, count: number, spread: BatchSpread, notBefore: Date): { slots: Slot[]; capacity: number } {
  const all = generateSlots(rule, { notBefore, limit: 5000 });
  const n = Math.min(count, all.length);
  if (spread === "sequential" || n === 0) return { slots: all.slice(0, n), capacity: all.length };
  const slots = Array.from({ length: n }, (_, k) => all[Math.floor((k * all.length) / n)]!);
  return { slots, capacity: all.length };
}

/**
 * Plano do lote: cada conteúdo (na ordem dada) recebe um horário e vai para todos os perfis
 * compatíveis. Sem horário ou incompatível → listado em `skipped`, nunca descartado em silêncio.
 */
export function buildBatchPlan(input: { rule: ScheduleRule & { endDate: string }; media: PlanMedia[]; targets: PlanTarget[]; spread: BatchSpread; notBefore: Date }): BatchPlan {
  const { slots, capacity } = pickBatchSlots(input.rule, input.media.length, input.spread, input.notBefore);
  const jobs: BatchJob[] = [];
  const skipped: SkippedItem[] = [];
  input.media.forEach((item, i) => {
    const slot = slots[i];
    for (const t of input.targets) {
      if (!slot) {
        skipped.push({ mediaId: item.mediaId, name: item.name, targetId: t.targetId, reason: "no_slot" });
        continue;
      }
      if (!isCompatible(item, t.platform, t.provider)) {
        skipped.push({ mediaId: item.mediaId, name: item.name, targetId: t.targetId, reason: "incompatible" });
        continue;
      }
      jobs.push({
        campaignMediaId: item.campaignMediaId,
        mediaId: item.mediaId,
        targetId: t.targetId,
        accountId: t.accountId,
        localDate: slot.localDate,
        localTime: slot.localTime,
        timezone: input.rule.timezone,
        scheduledAt: slot.scheduledAt,
        dstAdjusted: slot.dstAdjusted,
        postGroupKey: slot.scheduledAt,
      });
    }
  });
  return { jobs, skipped, capacity, slotsUsed: slots };
}
