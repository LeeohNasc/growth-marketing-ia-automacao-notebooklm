import { NextResponse, type NextRequest } from "next/server";
import { sameOrigin } from "@/lib/billing/server";
import { handleStorageUpload } from "@/lib/storage/upload-handler";
import { createClient } from "@/lib/supabase/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Envios para o armazenamento S3/R2 (preparado; só responde com `NEXT_PUBLIC_STORAGE_DRIVER=s3`).
 * Ações: put, confirm, mp_create, mp_sign, mp_list, mp_complete, mp_abort, copy. Ver lib/storage/upload-handler.ts.
 */
export async function POST(request: NextRequest) {
  if (!sameOrigin(request)) return NextResponse.json({ error: "origin" }, { status: 403 });
  const body = await request.json().catch(() => null);
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  const r = await handleStorageUpload(supabase, auth.user?.id ?? null, body);
  const headers = r.status === 429 && r.body.retryAfter ? { "Retry-After": String(r.body.retryAfter) } : undefined;
  return NextResponse.json(r.body, { status: r.status, headers });
}
