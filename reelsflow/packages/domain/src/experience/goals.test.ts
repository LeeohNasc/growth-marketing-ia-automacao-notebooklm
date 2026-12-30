import { describe, expect, it } from "vitest";
import { DEFAULT_SHORTCUTS, GOAL_SHORTCUTS, SHORTCUTS, USER_GOALS, goalsSummary, journeySteps, normalizeGoals, personalizedShortcuts, type ExperienceContext } from "./goals";

const owner: ExperienceContext = { role: "owner", seats: 1, workspaceCount: 1 };
const ids = (xs: { id: string }[]) => xs.map((x) => x.id);

describe("objetivos de uso (V6.0)", () => {
  it("normaliza: só os 8 objetivos válidos, sem repetir, na ordem escolhida", () => {
    expect(normalizeGoals(["youtuber", "x", "clipper", "youtuber", 3, null])).toEqual(["youtuber", "clipper"]);
    expect(normalizeGoals("clipper")).toEqual([]);
    expect(normalizeGoals(undefined)).toEqual([]);
  });

  it("sem objetivo: os mesmos atalhos que o Início já tinha (contas existentes não mudam)", () => {
    expect(ids(personalizedShortcuts([], owner))).toEqual(DEFAULT_SHORTCUTS);
  });

  it("cada um dos 8 perfis gera atalhos próprios, só com telas existentes e sem repetir", () => {
    const seen = new Set<string>();
    for (const g of USER_GOALS) {
      const s = personalizedShortcuts([g], { role: "owner", seats: 20, workspaceCount: 3 });
      expect(s.length).toBeGreaterThanOrEqual(3);
      expect(new Set(ids(s)).size).toBe(s.length);
      for (const x of s) expect(SHORTCUTS[x.id]).toBeDefined();
      seen.add(ids(s).join(","));
    }
    expect(seen.size).toBe(USER_GOALS.length); // nenhum perfil igual a outro
  });

  it("pedido do briefing: clipador → cortes, edição e exportação em lote; social media → calendário, campanhas, publicações, resultados", () => {
    expect(ids(personalizedShortcuts(["clipper"], owner)).slice(0, 3)).toEqual(["auto_clips", "studio", "batch_export"]);
    expect(ids(personalizedShortcuts(["social_media"], owner))).toEqual(["calendar", "campaigns", "quick_post", "queue", "analytics"]);
    expect(personalizedShortcuts(["youtuber"], owner)[0]!.label).toBe("Shorts a partir de vídeos");
  });

  it("vários objetivos: alterna entre eles, junta repetidos e respeita o máximo", () => {
    const s = personalizedShortcuts(["clipper", "youtuber"], owner);
    expect(s.length).toBeLessThanOrEqual(6);
    const auto = s.find((x) => x.id === "auto_clips")!;
    expect(auto.goals).toEqual(["clipper", "youtuber"]);
    expect(auto.label).toBe("Cortes automáticos"); // rótulo neutro com vários objetivos
  });

  it("papel e plano: leitor não vê ações de edição; Equipe só com mais de 1 assento e para admin; trocar workspace só com 2+", () => {
    const viewer = personalizedShortcuts(["clipper", "social_media", "agency"], { role: "viewer", seats: 20, workspaceCount: 1 });
    for (const x of viewer) expect(["viewWorkspace"]).toContain(x.needs);
    expect(ids(personalizedShortcuts(["agency"], { role: "owner", seats: 1, workspaceCount: 1 }))).not.toContain("team");
    expect(ids(personalizedShortcuts(["agency"], { role: "owner", seats: 1, workspaceCount: 1 }))).not.toContain("switch_workspace");
    expect(ids(personalizedShortcuts(["agency"], { role: "owner", seats: 3, workspaceCount: 2 }))).toEqual(expect.arrayContaining(["team", "switch_workspace"]));
    expect(ids(personalizedShortcuts(["agency"], { role: "editor", seats: 3, workspaceCount: 2 }))).not.toContain("team");
  });

  it("jornada: 7 passos na ordem para quem edita; leitor vê só o que pode abrir; progresso só onde há sinal real", () => {
    const j = journeySteps(owner, { media: true, projects: false, exported: false, scheduled: false });
    expect(j.map((x) => x.label)).toEqual(["Importar", "Criar", "Editar", "Revisar", "Exportar", "Agendar", "Analisar"]);
    expect(j.map((x) => x.done)).toEqual([true, false, null, null, false, false, null]);
    expect(journeySteps({ ...owner, role: "viewer" }, { media: true, projects: true, exported: true, scheduled: true }).map((x) => x.id)).toEqual(["review", "analyze"]);
  });

  it("resumo do título", () => {
    expect(goalsSummary([])).toBe("");
    expect(goalsSummary(["podcaster"])).toBe("Podcaster");
    expect(goalsSummary(["podcaster", "youtuber", "agency"])).toBe("Podcaster e mais 2");
  });

  it("todo atalho de objetivo existe no catálogo", () => {
    for (const g of USER_GOALS) for (const e of GOAL_SHORTCUTS[g]) expect(SHORTCUTS[e.id]).toBeDefined();
  });
});
