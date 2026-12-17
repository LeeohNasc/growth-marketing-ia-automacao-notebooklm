import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { availability, secretOk, syncRun } from "@/lib/providers/youtube-import";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

/**
 * Webhook ad hoc da Apify (eventos ACTOR.RUN.SUCCEEDED/FAILED/ABORTED/TIMED_OUT, payload padrão da documentação:
 * { userId, createdAt, eventType, eventData: { actorId, actorRunId }, resource: Run }).
 *  - autenticação: cabeçalho x-zellon-webhook-secret (definido no headersTemplate ao iniciar a execução), comparado
 *    em tempo constante com APIFY_WEBHOOK_SECRET;
 *  - o corpo só serve para saber QUAL execução mudou: o estado é relido na API da Apify com o token do servidor;
 *  - idempotente (a Apify pode reenviar): a sincronização no banco é monotônica;
 *  - responde rápido (a Apify espera até 2 min e reenvia em erro); sem sessão de usuário — a chave do servidor
 *    autoriza só a função de sincronização.
 */

const Body = z.object({
  eventType: z.string().max(60).optional(),
  eventData: z.object({ actorRunId: z.string().regex(/^[A-Za-z0-9]{6,40}$/) }).partial().optional(),
  resource: z.object({ id: z.string().regex(/^[A-Za-z0-9]{6,40}$/) }).partial().optional(),
});

export async function POST(request: NextRequest) {
  const av = availability();
  if (!av.available) return NextResponse.json({ ok: false }, { status: 503 });
  if (!secretOk(request.headers.get("x-zellon-webhook-secret"), av.secret)) return NextResponse.json({ ok: false }, { status: 401 });
  const raw = await request.text();
  if (raw.length > 512 * 1024) return NextResponse.json({ ok: false }, { status: 413 });
  let parsed: z.infer<typeof Body>;
  try {
    parsed = Body.parse(JSON.parse(raw));
  } catch {
    return NextResponse.json({ ok: false }, { status: 400 });
  }
  const runId = parsed.eventData?.actorRunId ?? parsed.resource?.id;
  if (!runId) return NextResponse.json({ ok: false }, { status: 400 });
  const supabase = await createClient(); // sem cookies do usuário: papel anon, só a RPC com chave
  try {
    const status = await syncRun(supabase, av, runId);
    return NextResponse.json({ ok: true, status });
  } catch {
    return NextResponse.json({ ok: false }, { status: 502 }); // a Apify reenviará
  }
}
