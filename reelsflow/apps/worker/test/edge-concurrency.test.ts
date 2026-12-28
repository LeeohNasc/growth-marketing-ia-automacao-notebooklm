import { describe, expect, it } from "vitest";
import { edgeConcurrency } from "../src/edge.js";

describe("paralelismo da Edge Function", () => {
  it("padrão 3 quando ausente ou inválido", () => {
    for (const v of [undefined, 0, -2, 2.5, Number.NaN]) expect(edgeConcurrency(v)).toBe(3);
  });
  it("aceita 1–10 e limita acima de 10", () => {
    expect(edgeConcurrency(1)).toBe(1);
    expect(edgeConcurrency(8)).toBe(8);
    expect(edgeConcurrency(50)).toBe(10);
  });
});
