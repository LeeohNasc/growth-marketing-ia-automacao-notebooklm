import "server-only";
import { DEFAULT_MAX_UPLOAD_BYTES } from "@reelsflow/domain";
import { createClient } from "@/lib/supabase/server";

/** Mesmo cálculo de app.max_upload_bytes: limite do plano, senão 50 MB. */
export async function maxUploadBytes(workspaceId: string): Promise<number> {
  const supabase = await createClient();
  const { data } = await supabase.from("subscriptions").select("limits").eq("workspace_id", workspaceId).maybeSingle();
  const limits = data?.limits as { max_upload_bytes?: number } | null;
  return typeof limits?.max_upload_bytes === "number" ? limits.max_upload_bytes : DEFAULT_MAX_UPLOAD_BYTES;
}

/** Capacidade real de armazenamento (migration 51): menor entre o plano e o teto da infraestrutura atual. */
export type StorageCapacity = {
  used_bytes: number;
  limit_bytes: number;
  plan_limit_bytes: number | null;
  max_file_bytes: number;
  service_full: boolean;
  service_free_bytes: number;
};

export async function storageCapacity(workspaceId: string): Promise<StorageCapacity | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("storage_capacity", { p_workspace: workspaceId });
  return error || !data ? null : (data as unknown as StorageCapacity);
}
