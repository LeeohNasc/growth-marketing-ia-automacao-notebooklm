"use client";
import { useCallback, useEffect, useState } from "react";
import type { AiFeature, AiOutput } from "@reelsflow/domain";

export type AiResponse<F extends AiFeature> =
  | { ok: true; output: AiOutput<F>; cached: boolean; usage: { model: string; inputTokens: number; outputTokens: number; costMicros: number; latencyMs: number } }
  | { ok: false; code: string; message: string };

/** Chama a IA pelo servidor (a chave nunca chega ao navegador). Erros de rede viram mensagem legível. */
export async function callAi<F extends AiFeature>(workspace: string, feature: F, input: unknown, regenerate = false): Promise<AiResponse<F>> {
  try {
    const res = await fetch("/api/ai", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ workspace, feature, input, regenerate }),
    });
    const json = (await res.json().catch(() => null)) as AiResponse<F> | null;
    if (json && typeof json === "object" && "ok" in json) return json;
    return { ok: false, code: "provider_error", message: "Não foi possível usar a IA agora. Tente de novo." };
  } catch {
    return { ok: false, code: "network", message: "Sem conexão. Confira a internet e tente de novo." };
  }
}

export type AiUsage = {
  ok: boolean;
  configured?: boolean;
  enabled?: boolean;
  can_use?: boolean;
  default_language?: "pt-BR" | "en" | "es";
  user_day_used?: number;
  user_day_limit?: number;
  workspace_month_used?: number;
  workspace_month_limit?: number;
};

export function useAiUsage(workspace: string) {
  const [usage, setUsage] = useState<AiUsage | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!workspace) return; // V6.0: sem workspace (IA indisponível na tela) não consulta
    let alive = true;
    fetch(`/api/ai/usage?workspace=${encodeURIComponent(workspace)}`, { cache: "no-store" })
      .then((res) => res.json() as Promise<AiUsage>)
      .then((u) => alive && setUsage(u))
      .catch(() => alive && setUsage({ ok: false }));
    return () => {
      alive = false;
    };
  }, [workspace, tick]);
  const refresh = useCallback(() => setTick((t) => t + 1), []);
  return { usage, refresh };
}

export const AI_NETWORK_OPTIONS = [
  { value: "instagram", label: "Instagram" },
  { value: "facebook", label: "Facebook" },
  { value: "tiktok", label: "TikTok" },
  { value: "youtube", label: "YouTube" },
] as const;
export const AI_LANGUAGE_OPTIONS = [
  { value: "pt-BR", label: "Português (Brasil)" },
  { value: "en", label: "English" },
  { value: "es", label: "Español" },
] as const;
export const AI_TONE_OPTIONS = [
  { value: "profissional", label: "Profissional" },
  { value: "descontraido", label: "Descontraído" },
  { value: "inspirador", label: "Inspirador" },
  { value: "educativo", label: "Educativo" },
  { value: "divertido", label: "Divertido" },
  { value: "persuasivo", label: "Persuasivo" },
  { value: "empatico", label: "Empático" },
] as const;
