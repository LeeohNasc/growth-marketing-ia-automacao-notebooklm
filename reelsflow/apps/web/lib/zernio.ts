import "server-only";
import { createClient } from "@/lib/supabase/server";

/** Interruptor do app (Vercel). A Edge Function `zernio-connect` exige também o seu. */
export const zernioSelfConnectFlag = () => process.env.ZERNIO_SELF_CONNECT?.trim().toLowerCase() === "true";

/**
 * Estado real da conexão pela Zernio, para a página só oferecer "Conectar" quando ela funciona:
 * - `off`: o app não liga a conexão direta neste ambiente;
 * - `unconfigured`: a função não está publicada, está desligada ou falta configuração (chave, endereço de retorno);
 * - `unreachable`: a função não respondeu a tempo;
 * - `ready`: pronta para iniciar a autorização.
 */
export type ZernioStatus = "off" | "unconfigured" | "unreachable" | "ready";

/** Cache curto por instância: a prontidão muda só quando alguém configura a função; evita uma chamada a cada página. */
let cached: { status: ZernioStatus; until: number } | null = null;
const ttl = () => { const v = Number(process.env.ZERNIO_STATUS_CACHE_MS); return Number.isFinite(v) && v >= 0 ? v : 60_000; };

export async function zernioConnectStatus(): Promise<ZernioStatus> {
  if (!zernioSelfConnectFlag()) return "off";
  if (cached && cached.until > Date.now()) return cached.status;
  const status = await probe();
  // "unreachable" não entra no cache: a próxima página tenta de novo.
  cached = status === "unreachable" ? null : { status, until: Date.now() + ttl() };
  return status;
}

async function probe(): Promise<ZernioStatus> {
  const supabase = await createClient();
  try {
    const { data, error } = await supabase.functions.invoke<{ ready?: boolean }>("zernio-connect", {
      body: { action: "status" },
      timeout: 4000,
    });
    if (!error) return data?.ready === true ? "ready" : "unconfigured";
    const status = (error as { context?: Response }).context?.status;
    // 404 (função ausente ou desligada), 503 (sem chave) e 400: configuração. Rede ou 5xx: indisponível no momento.
    return typeof status === "number" && (status < 500 || status === 503) ? "unconfigured" : "unreachable";
  } catch {
    return "unreachable";
  }
}
