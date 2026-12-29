import { describe, expect, it } from "vitest";
import { foldText, normalizeTagName, parseTagFilter, searchPattern } from "./library-search";

describe("V5.0 — busca da biblioteca", () => {
  it("dobra acentos e caixa", () => {
    expect(foldText("Promoção de VERÃO — Ação")).toBe("promocao de verao — acao");
    expect(foldText("Ñandú Über")).toBe("nandu uber");
  });
  it("padrão de busca: escapa curingas, ignora vazio", () => {
    expect(searchPattern("  50% OFF_  ")).toBe("%50\\% off\\_%");
    expect(searchPattern("   ")).toBeNull();
    expect(searchPattern("x".repeat(300))!.length).toBe(102);
  });
  it("nome de tag e filtro da URL", () => {
    expect(normalizeTagName("  Black,  Friday; ")).toBe("Black Friday");
    expect(normalizeTagName(" , ")).toBeNull();
    const a = "11111111-2222-4333-8444-555555555555";
    expect(parseTagFilter(`${a},x,${a.toUpperCase()}`)).toEqual([a]);
  });
});
