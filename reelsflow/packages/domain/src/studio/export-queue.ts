/**
 * Batch Export Engine V5.1 — estado da fila de exportação em lote (puro, sem navegador).
 *
 * Regras: um item por vez (sequencial); falha de um item não para a fila; cancelar afeta só os pendentes (o item
 * em andamento é interrompido pelo sinal de cancelamento do renderizador); "tentar de novo" volta só os que
 * falharam. Ao recarregar a página, um item que estava em andamento volta a pendente ("interrompido"): nada roda
 * com o navegador fechado. O limite de itens é o mesmo da edição em massa (BULK_MAX).
 */
import { BULK_MAX } from "./bulk";

export type ExportItemStatus = "pending" | "running" | "done" | "error" | "canceled";
export type ExportItem = {
  /** id do projeto do Studio */
  id: string;
  title: string;
  status: ExportItemStatus;
  /** 0..1 do item atual */
  progress: number;
  /** MP4 na Biblioteca (quando concluído) */
  mediaId?: string;
  bytes?: number;
  /** tempo de processamento (ms) */
  ms?: number;
  error?: string;
  /** voltou a pendente porque a página foi fechada/recarregada durante a exportação */
  interrupted?: boolean;
};
export type ExportOptions = {
  brandKitId: string | null;
  /** null = manter o formato de cada projeto */
  format: "9:16" | "1:1" | "4:5" | "16:9" | null;
  resolution: 1920 | 1280;
};
export type ExportQueue = { version: 1; items: ExportItem[]; options: ExportOptions; createdAt: string };

export const EXPORT_QUEUE_MAX = BULK_MAX;
export const DEFAULT_EXPORT_OPTIONS: ExportOptions = { brandKitId: null, format: null, resolution: 1920 };

const FORMATS = ["9:16", "1:1", "4:5", "16:9"] as const;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STATUSES: readonly ExportItemStatus[] = ["pending", "running", "done", "error", "canceled"];

export function createExportQueue(projects: readonly { id: string; title: string }[], options: ExportOptions, now = new Date()): ExportQueue {
  const seen = new Set<string>();
  const items: ExportItem[] = [];
  for (const p of projects) {
    if (seen.has(p.id) || items.length >= EXPORT_QUEUE_MAX) continue;
    seen.add(p.id);
    items.push({ id: p.id, title: (p.title || "Vídeo").slice(0, 120), status: "pending", progress: 0 });
  }
  return { version: 1, items, options: normalizeExportOptions(options), createdAt: now.toISOString() };
}

export function normalizeExportOptions(v: unknown): ExportOptions {
  const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  return {
    brandKitId: typeof o.brandKitId === "string" && UUID.test(o.brandKitId) ? o.brandKitId : null,
    format: FORMATS.find((f) => f === o.format) ?? null,
    resolution: o.resolution === 1280 ? 1280 : 1920,
  };
}

const patch = (q: ExportQueue, id: string, p: Partial<ExportItem>): ExportQueue => ({ ...q, items: q.items.map((x) => (x.id === id ? { ...x, ...p } : x)) });

/** Próximo item a exportar (o primeiro pendente), ou null. Nunca devolve um segundo item com outro em andamento. */
export function nextExportItem(q: ExportQueue): ExportItem | null {
  if (q.items.some((x) => x.status === "running")) return null;
  return q.items.find((x) => x.status === "pending") ?? null;
}
export const markExportRunning = (q: ExportQueue, id: string) => patch(q, id, { status: "running", progress: 0, error: undefined, interrupted: undefined });
export const markExportProgress = (q: ExportQueue, id: string, progress: number) => patch(q, id, { progress: Math.max(0, Math.min(1, progress)) });
export const markExportDone = (q: ExportQueue, id: string, r: { mediaId: string; bytes?: number; ms?: number }) => patch(q, id, { status: "done", progress: 1, ...r, error: undefined });
export const markExportError = (q: ExportQueue, id: string, error: string) => patch(q, id, { status: "error", error: error.slice(0, 300) });
/** Item em andamento cancelado pela pessoa: fica "cancelado" (não conta como falha). */
export const markExportCanceled = (q: ExportQueue, id: string) => patch(q, id, { status: "canceled", progress: 0 });

/** Cancela todos os pendentes (o item em andamento é interrompido à parte, pelo sinal do renderizador). */
export function cancelPendingExports(q: ExportQueue): ExportQueue {
  return { ...q, items: q.items.map((x) => (x.status === "pending" ? { ...x, status: "canceled" as const } : x)) };
}
/** Remove um item ainda pendente da fila. */
export function removeExportItem(q: ExportQueue, id: string): ExportQueue {
  return { ...q, items: q.items.filter((x) => !(x.id === id && (x.status === "pending" || x.status === "canceled"))) };
}
/** Volta para pendente só os que falharam (e, se pedido, os cancelados). Concluídos nunca são refeitos. */
export function retryFailedExports(q: ExportQueue, includeCanceled = false): ExportQueue {
  return {
    ...q,
    items: q.items.map((x) => (x.status === "error" || (includeCanceled && x.status === "canceled") ? { ...x, status: "pending" as const, progress: 0, error: undefined } : x)),
  };
}
/** Depois de recarregar a página: o que estava em andamento não terminou; volta a pendente, marcado. */
export function recoverExportQueue(q: ExportQueue): ExportQueue {
  return { ...q, items: q.items.map((x) => (x.status === "running" ? { ...x, status: "pending" as const, progress: 0, interrupted: true } : x)) };
}

export type ExportSummary = { total: number; done: number; failed: number; canceled: number; pending: number; running: number; progress: number; bytes: number };
export function exportSummary(q: ExportQueue): ExportSummary {
  const c = (s: ExportItemStatus) => q.items.filter((x) => x.status === s).length;
  const active = q.items.filter((x) => x.status !== "canceled");
  const work = active.reduce((n, x) => n + (x.status === "done" || x.status === "error" ? 1 : x.status === "running" ? x.progress : 0), 0);
  return {
    total: q.items.length,
    done: c("done"),
    failed: c("error"),
    canceled: c("canceled"),
    pending: c("pending"),
    running: c("running"),
    progress: active.length ? work / active.length : 0,
    bytes: q.items.reduce((n, x) => n + (x.status === "done" ? (x.bytes ?? 0) : 0), 0),
  };
}

/** Lê a fila salva no navegador (localStorage). Qualquer coisa inválida é descartada. */
export function parseExportQueue(raw: string | null): ExportQueue | null {
  if (!raw || raw.length > 200_000) return null;
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return null;
  }
  const o = v as Partial<ExportQueue> | null;
  if (!o || o.version !== 1 || !Array.isArray(o.items)) return null;
  const items: ExportItem[] = [];
  for (const it of o.items.slice(0, EXPORT_QUEUE_MAX)) {
    const x = it as Partial<ExportItem>;
    if (typeof x?.id !== "string" || !UUID.test(x.id) || !STATUSES.includes(x.status as ExportItemStatus)) continue;
    items.push({
      id: x.id,
      title: typeof x.title === "string" ? x.title.slice(0, 120) : "Vídeo",
      status: x.status as ExportItemStatus,
      progress: x.status === "done" ? 1 : 0,
      ...(typeof x.mediaId === "string" && UUID.test(x.mediaId) ? { mediaId: x.mediaId } : {}),
      ...(typeof x.bytes === "number" && x.bytes >= 0 ? { bytes: x.bytes } : {}),
      ...(typeof x.ms === "number" && x.ms >= 0 ? { ms: x.ms } : {}),
      ...(typeof x.error === "string" ? { error: x.error.slice(0, 300) } : {}),
      ...(x.interrupted ? { interrupted: true } : {}),
    });
  }
  if (!items.length) return null;
  return recoverExportQueue({ version: 1, items, options: normalizeExportOptions(o.options), createdAt: typeof o.createdAt === "string" ? o.createdAt : new Date(0).toISOString() });
}
export const serializeExportQueue = (q: ExportQueue) => JSON.stringify({ ...q, items: q.items.map(({ progress: _p, ...x }) => x) });

/** V6.0: chave do estado salvo no navegador — por usuário E workspace (versão 2 do formato da chave). */
export function exportQueueStorageKey(userId: string, workspaceId: string): string {
  return `zellon:export-queue:v2:${userId}:${workspaceId}`;
}
