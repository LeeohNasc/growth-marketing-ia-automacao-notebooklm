import "server-only";
import { aiConfig } from "./server";

/**
 * Verifica, sem gastar tokens, quais modelos a conta do provedor realmente oferece (GET /models), com cache de 1 hora.
 * `unknown` quando não foi possível consultar (rede/timeout): não bloqueia, mas fica registrado.
 */
type Check = { at: number; ids: Set<string> | null; error?: string };
let last: Check | null = null;

export async function availableModels(): Promise<Check> {
  if (last && Date.now() - last.at < 3600_000 && last.ids) return last;
  const cfg = aiConfig();
  if (!cfg.apiKey) return { at: Date.now(), ids: null, error: "no_key" };
  const base = cfg.baseURL ?? "https://api.groq.com/openai/v1";
  try {
    const res = await fetch(`${base}/models`, { headers: { authorization: `Bearer ${cfg.apiKey}` }, signal: AbortSignal.timeout(5000), cache: "no-store" });
    if (!res.ok) {
      last = { at: Date.now(), ids: null, error: `http_${res.status}` };
      return last;
    }
    const body = (await res.json()) as { data?: { id?: string; active?: boolean }[] };
    if (!Array.isArray(body.data)) {
      last = { at: Date.now(), ids: null, error: "bad_body" };
      return last;
    }
    last = { at: Date.now(), ids: new Set(body.data.filter((m) => m.active !== false && m.id).map((m) => m.id!)) };
    return last;
  } catch (e) {
    last = { at: Date.now(), ids: null, error: (e as Error)?.name ?? "error" };
    return last;
  }
}

/** true = confirmado; false = a conta NÃO tem o modelo; null = não deu para verificar agora. */
export async function modelAvailable(model: string): Promise<boolean | null> {
  const c = await availableModels();
  return c.ids ? c.ids.has(model) : null;
}
