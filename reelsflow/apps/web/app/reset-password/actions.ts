"use server";
import { redirect } from "next/navigation";
import { fieldErrors, resetPasswordSchema } from "@reelsflow/domain";
import type { ActionState } from "@/lib/action-state";
import { authError, translateFieldErrors } from "@/lib/i18n";
import { getT } from "@/lib/i18n/server";
import { createClient } from "@/lib/supabase/server";

export async function resetPasswordAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { t } = await getT();
  const parsed = resetPasswordSchema.safeParse({ password: formData.get("password"), confirm: formData.get("confirm") });
  if (!parsed.success) return { fieldErrors: translateFieldErrors(fieldErrors(parsed.error), t) };

  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) redirect("/login?notice=link-invalid");

  const { error } = await supabase.auth.updateUser({ password: parsed.data.password });
  if (error) return { message: authError(t, error.code) };

  // Encerra todas as sessões (inclusive outros dispositivos) após troca de senha.
  await supabase.auth.signOut({ scope: "global" });
  redirect("/login?notice=password-updated");
}
