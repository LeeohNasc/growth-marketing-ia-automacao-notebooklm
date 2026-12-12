import { describe, expect, it } from "vitest";
import { batchEndDate, buildBatchPlan, pickBatchSlots } from "./batch";
import type { PlanMedia, PlanTarget } from "./plan";

const SP = "America/Sao_Paulo";
const NOW = new Date("2026-11-19T12:00:00Z");
const ALL = [1, 2, 3, 4, 5, 6, 7];
const media = (n: number, kind: "image" | "video" = "image"): PlanMedia[] =>
  Array.from({ length: n }, (_, i) => ({ campaignMediaId: `cm${i}`, mediaId: `m${i}`, name: `p${i}`, compatibility: { rulesVersion: "t", kind, platforms: {} as never } }));
const target = (id: string, platform: PlanTarget["platform"] = "mock", provider: PlanTarget["provider"] = "native"): PlanTarget => ({ targetId: id, accountId: `a-${id}`, platform, provider, offsetMinutes: 0 });

describe("planejamento em lote", () => {
  it("período: 7, 30 e 90 dias contam o dia inicial", () => {
    expect(batchEndDate("2026-12-01", 7)).toBe("2026-12-07");
    expect(batchEndDate("2026-12-01", 30)).toBe("2026-12-30");
    expect(batchEndDate("2026-12-01", 90)).toBe("2027-02-28");
  });

  it("30 pôsteres em 30 dias, 1 por dia: um por dia, sem repetir horário nem conteúdo", () => {
    const rule = { timezone: SP, weekdays: ALL, times: ["09:00"], startDate: "2026-12-01", endDate: batchEndDate("2026-12-01", 30) };
    const p = buildBatchPlan({ rule, media: media(30), targets: [target("t1")], spread: "even", notBefore: NOW });
    expect(p.jobs).toHaveLength(30);
    expect(p.capacity).toBe(30);
    expect(new Set(p.jobs.map((j) => j.localDate)).size).toBe(30);
    expect(new Set(p.jobs.map((j) => j.mediaId)).size).toBe(30);
    expect(p.jobs[0]).toMatchObject({ localDate: "2026-12-01", localTime: "09:00", scheduledAt: "2026-12-01T12:00:00Z" });
    expect(p.jobs[29]!.localDate).toBe("2026-12-30");
  });

  it("espalhar: 10 conteúdos em 30 dias ficam a cada 3 dias; sequencial ocupa os 10 primeiros", () => {
    const rule = { timezone: SP, weekdays: ALL, times: ["09:00"], startDate: "2026-12-01", endDate: "2026-12-30" };
    const even = pickBatchSlots(rule, 10, "even", NOW).slots.map((s) => s.localDate);
    expect(even.slice(0, 3)).toEqual(["2026-12-01", "2026-12-04", "2026-12-07"]);
    expect(even.at(-1)).toBe("2026-12-28");
    const seq = pickBatchSlots(rule, 10, "sequential", NOW).slots.map((s) => s.localDate);
    expect(seq.at(-1)).toBe("2026-12-10");
  });

  it("determinístico: mesmas entradas, mesmo plano", () => {
    const rule = { timezone: SP, weekdays: [1, 3, 5], times: ["09:00", "18:30"], startDate: "2026-12-01", endDate: "2027-01-29" };
    const a = buildBatchPlan({ rule, media: media(17), targets: [target("t1"), target("t2")], spread: "even", notBefore: NOW });
    const b = buildBatchPlan({ rule, media: media(17), targets: [target("t1"), target("t2")], spread: "even", notBefore: NOW });
    expect(a).toEqual(b);
    expect(a.jobs).toHaveLength(34);
    // multiperfil: mesmo conteúdo no mesmo horário em cada perfil, nenhum par (perfil, horário) repetido
    expect(new Set(a.jobs.map((j) => `${j.accountId}|${j.scheduledAt}`)).size).toBe(34);
  });

  it("mais conteúdos que horários: os excedentes aparecem como sem horário", () => {
    const rule = { timezone: SP, weekdays: ALL, times: ["09:00"], startDate: "2026-12-01", endDate: "2026-12-07" };
    const p = buildBatchPlan({ rule, media: media(9), targets: [target("t1")], spread: "even", notBefore: NOW });
    expect(p.jobs).toHaveLength(7);
    expect(p.skipped.filter((s) => s.reason === "no_slot")).toHaveLength(2);
  });

  it("horário de verão (Nova York): 02:30 inexistente em 14/03 é ajustado e sinalizado", () => {
    const rule = { timezone: "America/New_York", weekdays: ALL, times: ["02:30"], startDate: "2027-03-13", endDate: "2027-03-15" };
    const s = pickBatchSlots(rule, 3, "sequential", NOW).slots;
    expect(s.map((x) => x.localDate)).toEqual(["2027-03-13", "2027-03-14", "2027-03-15"]);
    expect(s[1]!.dstAdjusted).toBe(true);
    expect(s[0]!.dstAdjusted || s[2]!.dstAdjusted).toBe(false);
  });

  it("imagem em perfil sem suporte é pulada e listada (TikTok nativo)", () => {
    const rule = { timezone: SP, weekdays: ALL, times: ["09:00"], startDate: "2026-12-01", endDate: "2026-12-03" };
    const p = buildBatchPlan({ rule, media: media(2), targets: [target("ok"), target("tk", "tiktok", "native")], spread: "even", notBefore: NOW });
    expect(p.jobs.map((j) => j.targetId)).toEqual(["ok", "ok"]);
    expect(p.skipped.map((s) => s.reason)).toEqual(["incompatible", "incompatible"]);
  });

  it("não agenda no passado: começa depois de notBefore", () => {
    const rule = { timezone: SP, weekdays: ALL, times: ["09:00"], startDate: "2026-11-01", endDate: "2026-11-25" };
    const s = pickBatchSlots(rule, 3, "sequential", NOW).slots;
    expect(Date.parse(s[0]!.scheduledAt)).toBeGreaterThan(NOW.getTime());
  });
});
