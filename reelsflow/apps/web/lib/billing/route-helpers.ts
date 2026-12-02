import "server-only";
import { NextResponse } from "next/server";
import { BillingError } from "./core";
import { siteUrl } from "@/lib/env";
import { createClient } from "@/lib/supabase/server";

/** Usuário logado + workspace visível a ele (RLS). A permissão de cobrança é conferida depois, no banco. */
export async function billingRequest(form: FormData): Promise<{ userId: string; ws: { id: string; slug: string } } | NextResponse> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.redirect(siteUrl("/login"), 303);
  const workspaceId = String(form.get("workspace") ?? "");
  const { data: ws } = /^[0-9a-f-]{36}$/i.test(workspaceId)
    ? await supabase.from("workspaces").select("id, slug").eq("id", workspaceId).maybeSingle()
    : { data: null };
  if (!ws) return new NextResponse("Não encontrado.", { status: 404 });
  return { userId: user.id, ws };
}

export function billingBack(slug: string, query: string) {
  return NextResponse.redirect(siteUrl(`/w/${slug}/billing?${query}`), 303);
}

export function errorCode(err: unknown): string {
  return err instanceof BillingError ? err.code : "provider";
}
