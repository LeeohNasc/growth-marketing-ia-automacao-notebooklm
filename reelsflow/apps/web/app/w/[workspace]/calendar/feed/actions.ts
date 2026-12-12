"use server";
import { revalidatePath } from "next/cache";
import { can } from "@reelsflow/domain";
import { requireWorkspace } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";

export type SwapResult = { ok: true } | { ok: false; message: string };

/**
 * Prévia do feed: troca os horários de duas publicações FUTURAS do mesmo perfil (swap_job_times, migration 32).
 * Atômico no banco; não muda status (planejado continua planejado) nem toca em publicações concluídas.
 */
export async function swapJobTimesAction(slug: string, a: string, b: string): Promise<SwapResult> {
  const { role } = await requireWorkspace(slug);
  if (!can(role, "editContent")) return { ok: false, message: "Seu papel neste workspace é somente leitura." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("swap_job_times", { p_a: a, p_b: b });
  revalidatePath(`/w/${slug}/calendar/feed`);
  revalidatePath(`/w/${slug}/calendar`);
  if (!error) return { ok: true };
  const m = error.message;
  return {
    ok: false,
    message: m.includes("too close")
      ? "Uma das publicações está perto demais do horário para ser movida."
      : m.includes("different profiles")
        ? "Só é possível reordenar publicações do mesmo perfil."
        : m.includes("only planned or scheduled") || m.includes("not editable")
          ? "Uma das publicações já saiu, foi concluída ou cancelada. Atualize a página."
          : "Não foi possível reordenar. Atualize a página e tente de novo.",
  };
}
