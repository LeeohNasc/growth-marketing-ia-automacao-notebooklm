import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { asaasConfig, asaasHttpGateway, type AsaasDeps, type Rpc } from "./asaas";

/** Dependências do Asaas no servidor: API (Sandbox por padrão) + funções billing_* via service role. */
export function asaasDeps(): AsaasDeps {
  const cfg = asaasConfig();
  const admin = createAdminClient();
  if (!admin) throw new Error("SUPABASE_SERVICE_ROLE_KEY ausente.");
  const rpc: Rpc = async (fn, args) => {
    const { data, error } = await (admin.rpc as unknown as (f: string, a: Record<string, unknown>) => Promise<{ data: unknown; error: { message: string; code?: string } | null }>)(fn, args);
    if (error) throw Object.assign(new Error(error.message), { code: error.code });
    return data;
  };
  return { asaas: asaasHttpGateway({ baseUrl: cfg.baseUrl, apiKey: cfg.apiKey, userAgent: "zellon-ai" }), rpc, livemode: cfg.livemode };
}
