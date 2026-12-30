import "server-only";
import { cache } from "react";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import type { Details, Overview } from "./overview";
import type { V3 } from "./v3";

/**
 * Leituras do painel. A autorização é SEMPRE do banco: as funções recusam (42501) quem não for o administrador
 * ativo em sessão aal2 — aqui qualquer recusa vira 404. `cache` evita repetir a mesma chamada num render.
 */
export const getGate = cache(async () => {
  const supabase = await createClient();
  const { data } = await supabase.rpc("platform_admin_gate");
  return (data ?? "none") as "none" | "mfa_required" | "ok";
});

export const getOverview = cache(async (): Promise<Overview> => {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("platform_admin_overview");
  if (error || !data) notFound();
  return data as unknown as Overview;
});

export const getDetails = cache(async (days: 1 | 7 | 30): Promise<Details> => {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("platform_admin_details", { p_days: days });
  if (error || !data) notFound();
  return data as unknown as Details;
});

export const getV3 = cache(async (days: 7 | 30 | 90, category: string | null = null, stars: number | null = null): Promise<V3> => {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("platform_admin_v3", { p_days: days, p_category: category ?? undefined, p_stars: stars ?? undefined });
  if (error || !data) notFound();
  return data as unknown as V3;
});

/** Limpeza automática das tentativas de conexão abandonadas (mig 72): só contagens. Falha → "Não disponível". */
export type ZernioCleanup = {
  configured: boolean; scheduled: boolean; last_check_at: string | null;
  last_run: { at: string; finished_at: string | null; claimed: number; done: number; kept: number; retry: number; failed: boolean; error: string | null } | null;
  runs_24h: number; failed_24h: number; removed_7d: number; in_progress: number; queued: number; retrying: number; kept: number;
  kept_by_platform: Record<string, number>;
};
export const getZernioCleanup = cache(async (): Promise<ZernioCleanup | null> => {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("admin_zernio_cleanup_status");
  return error || !data ? null : (data as unknown as ZernioCleanup);
});

/** ?periodo=7|30|90 (padrão 30) para financeiro, satisfação e segurança. */
export function periodOf3(v: string | string[] | undefined): 7 | 30 | 90 {
  const n = Number(Array.isArray(v) ? v[0] : v);
  return n === 7 || n === 90 ? n : 30;
}

/** ?periodo=1|7|30 (padrão 7). Qualquer outro valor vira 7 — o banco faz a mesma normalização. */
export function periodOf(v: string | string[] | undefined): 1 | 7 | 30 {
  const n = Number(Array.isArray(v) ? v[0] : v);
  return n === 1 || n === 30 ? n : 7;
}

/** Deployment atual, lido das variáveis de sistema da Vercel (sem chamada externa). */
export function deployment() {
  const sha = process.env.VERCEL_GIT_COMMIT_SHA;
  return {
    env: process.env.VERCEL_ENV ?? null,
    commit: sha ? sha.slice(0, 7) : null,
    branch: process.env.VERCEL_GIT_COMMIT_REF ?? null,
    region: process.env.VERCEL_REGION ?? null,
    site: process.env.NEXT_PUBLIC_SITE_URL ?? "",
  };
}
