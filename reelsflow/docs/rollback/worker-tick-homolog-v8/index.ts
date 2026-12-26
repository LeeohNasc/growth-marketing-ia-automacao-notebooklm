// Rollback da Edge Function worker-tick da HOMOLOGAÇÃO (versão 8, antes do worker com R2). Reimplantar este arquivo.
// Homologação Zellon AI: worker-tick idêntico ao do repositório, fixado no commit ba7a968 (branch claude/zellon-redesign),
// com conclusão atômica de campanha (34), retentativa segura (35) e métricas sem contas pausadas.
// Só nesta demo: tenta ligar as contas SIMULADAS sem segredo (Deno.env.set não é suportado no Edge Runtime).
// Se o runtime não permitir, segue sem a flag. Sem ZERNIO_API_KEY nem chaves da Meta: nenhuma publicação real.
try {
  const orig = Deno.env.get.bind(Deno.env);
  Object.defineProperty(Deno.env, "get", { configurable: true, value: (k: string) => (k === "ENABLE_SIMULATED_ACCOUNTS" ? "true" : orig(k)) });
} catch (e) {
  console.log("flag de contas simuladas não aplicada:", String(e).slice(0, 80));
}
await import("https://raw.githubusercontent.com/LeeohNasc/growth-marketing-ia-automacao-notebooklm/ba7a9689632e1ffd758186e6713579d9f44dd487/reelsflow/supabase/functions/worker-tick/index.ts");
