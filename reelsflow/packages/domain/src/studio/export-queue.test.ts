import { describe, expect, it } from "vitest";
import {
  EXPORT_QUEUE_MAX,
  cancelPendingExports,
  createExportQueue,
  exportSummary,
  markExportCanceled,
  markExportDone,
  markExportError,
  markExportProgress,
  markExportRunning,
  nextExportItem,
  parseExportQueue,
  removeExportItem,
  retryFailedExports,
  serializeExportQueue,
  exportQueueStorageKey,
} from "./export-queue";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const projects = (n: number) => Array.from({ length: n }, (_, i) => ({ id: id(i + 1), title: `Corte ${i + 1}` }));
const opts = { brandKitId: null, format: null, resolution: 1920 as const };

describe("fila de exportação em lote", () => {
  it("é sequencial: nunca entrega um 2º item com outro em andamento; respeita o limite da edição em massa", () => {
    const q0 = createExportQueue([...projects(EXPORT_QUEUE_MAX + 5), ...projects(2)], opts);
    expect(q0.items).toHaveLength(EXPORT_QUEUE_MAX); // sem duplicatas e no limite
    const a = nextExportItem(q0)!;
    const q1 = markExportRunning(q0, a.id);
    expect(nextExportItem(q1)).toBeNull();
    const q2 = markExportDone(q1, a.id, { mediaId: id(99), bytes: 1000, ms: 50 });
    expect(nextExportItem(q2)!.id).toBe(id(2));
  });

  it("falha de um item não para a fila; repetir refaz só as falhas; concluídos nunca são refeitos", () => {
    let q = createExportQueue(projects(3), opts);
    q = markExportDone(markExportRunning(q, id(1)), id(1), { mediaId: id(91) });
    q = markExportError(markExportRunning(q, id(2)), id(2), "sem memória");
    expect(nextExportItem(q)!.id).toBe(id(3)); // segue para o próximo
    q = markExportDone(markExportRunning(q, id(3)), id(3), { mediaId: id(93) });
    expect(nextExportItem(q)).toBeNull();
    const r = retryFailedExports(q);
    expect(r.items.map((x) => x.status)).toEqual(["done", "pending", "done"]);
    expect(r.items[0]!.mediaId).toBe(id(91));
    expect(nextExportItem(r)!.id).toBe(id(2));
  });

  it("cancelar afeta só pendentes; o item em andamento é marcado à parte; remover só pendente/cancelado", () => {
    let q = markExportRunning(createExportQueue(projects(4), opts), id(1));
    q = cancelPendingExports(q);
    expect(q.items.map((x) => x.status)).toEqual(["running", "canceled", "canceled", "canceled"]);
    q = markExportCanceled(q, id(1));
    expect(exportSummary(q).canceled).toBe(4);
    expect(removeExportItem(q, id(2)).items).toHaveLength(3);
    const back = retryFailedExports(q, true);
    expect(back.items.every((x) => x.status === "pending")).toBe(true);
  });

  it("progresso total ignora cancelados e soma o item atual", () => {
    let q = createExportQueue(projects(4), opts);
    q = markExportDone(markExportRunning(q, id(1)), id(1), { mediaId: id(91), bytes: 2_000_000 });
    q = markExportProgress(markExportRunning(q, id(2)), id(2), 0.5);
    q = { ...q, items: q.items.map((x) => (x.id === id(4) ? { ...x, status: "canceled" as const } : x)) };
    const s = exportSummary(q);
    expect(s.progress).toBeCloseTo(1.5 / 3);
    expect(s).toMatchObject({ total: 4, done: 1, running: 1, pending: 1, canceled: 1, bytes: 2_000_000 });
    expect(markExportProgress(q, id(2), 7).items[1]!.progress).toBe(1);
  });

  it("estado salvo: o item em andamento volta a pendente (interrompido) e dados inválidos são descartados", () => {
    let q = createExportQueue(projects(2), { brandKitId: id(50), format: "1:1", resolution: 1280 });
    q = markExportDone(markExportRunning(q, id(1)), id(1), { mediaId: id(91), bytes: 10 });
    q = markExportProgress(markExportRunning(q, id(2)), id(2), 0.7);
    const back = parseExportQueue(serializeExportQueue(q))!;
    expect(back.items.map((x) => [x.status, x.interrupted ?? false, x.progress])).toEqual([["done", false, 1], ["pending", true, 0]]);
    expect(back.options).toEqual({ brandKitId: id(50), format: "1:1", resolution: 1280 });
    expect(parseExportQueue("{}")).toBeNull();
    expect(parseExportQueue("não é json")).toBeNull();
    expect(parseExportQueue(JSON.stringify({ version: 1, items: [{ id: "x", status: "done" }] }))).toBeNull();
    const bad = parseExportQueue(JSON.stringify({ version: 1, options: { format: "3:2", resolution: 4000, brandKitId: "drop table" }, items: [{ id: id(1), status: "weird" }, { id: id(2), status: "error", error: "x".repeat(900) }] }))!;
    expect(bad.items).toHaveLength(1);
    expect(bad.items[0]!.error!.length).toBe(300);
    expect(bad.options).toEqual({ brandKitId: null, format: null, resolution: 1920 });
  });

  it("V6.0: a chave do estado salvo separa usuários e workspaces", () => {
    const a = exportQueueStorageKey(id(1), id(9));
    expect(a).not.toBe(exportQueueStorageKey(id(2), id(9)));
    expect(a).not.toBe(exportQueueStorageKey(id(1), id(8)));
    expect(a).toContain(id(1));
    expect(a).toContain(id(9));
  });
});
