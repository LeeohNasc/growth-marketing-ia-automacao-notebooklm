import type { Db } from "../db";
import type { Logger } from "../log";

/** O que o processamento usa da Zernio (o ZernioClient real satisfaz esta interface). */
export type ZernioDisconnector = { disconnectAccount(accountId: string): Promise<void> };

export const ZERNIO_DISCONNECT_MAX_ATTEMPTS = 8;
/** Espera entre tentativas: 1, 2, 4… minutos, até 6 h. */
export const zernioDisconnectBackoffMinutes = (attempts: number) => Math.min(2 ** Math.max(0, attempts - 1), 360);

type Row = { id: string; external_account_id: string; workspace_id: string; protected: boolean; attempts: number };

/**
 * Processa a fila `zernio_disconnect_queue` (preenchida por gatilhos quando uma conta Zernio é removida,
 * desconectada ou some na exclusão de um workspace/usuário).
 *  - `enabled: false` → não chama a Zernio; os pedidos ficam pendentes (interruptor de implantação).
 *  - conta protegida (`settings.zernio_keep_on_remove`) → `skipped_protected`, sem chamada.
 *  - outra linha ATIVA usa a mesma conta Zernio → `skipped_shared`, sem chamada.
 *  - sucesso ou 404 (já desconectada) → `done` (idempotente).
 *  - erro → nova tentativa com espera crescente; ao esgotar, `failed` + alerta operacional.
 * Nunca registra tokens; o identificador da conta Zernio é um id opaco do provedor.
 */
export async function processZernioDisconnects(
  db: Db,
  deps: { zernio: ZernioDisconnector | null; log: Logger; enabled: boolean; batch?: number; maxAttempts?: number },
): Promise<{ done: number; skipped: number; retried: number; failed: number }> {
  const out = { done: 0, skipped: 0, retried: 0, failed: 0 };
  if (!deps.enabled || !deps.zernio) return out;
  const max = deps.maxAttempts ?? ZERNIO_DISCONNECT_MAX_ATTEMPTS;
  // Reserva o lote empurrando next_attempt_at: outro ciclo concorrente não pega os mesmos pedidos.
  const { rows } = await db.query<Row>(
    `update public.zernio_disconnect_queue q set next_attempt_at = now() + interval '5 minutes'
      where q.id in (select id from public.zernio_disconnect_queue
                      where status = 'pending' and next_attempt_at <= now()
                      order by next_attempt_at limit $1 for update skip locked)
      returning q.id::text, q.external_account_id, q.workspace_id::text, q.protected, q.attempts`,
    [deps.batch ?? 10],
  );
  for (const r of rows) {
    const finish = (status: string, note: string | null = null) =>
      db.query("update public.zernio_disconnect_queue set status = $2, finished_at = now(), last_error = $3 where id = $1 and status = 'pending'", [r.id, status, note]);
    if (r.protected) {
      await finish("skipped_protected");
      out.skipped++;
      continue;
    }
    const shared = await db.query(
      "select 1 from public.social_accounts where provider = 'zernio' and external_account_id = $1 and status <> 'disconnected' limit 1",
      [r.external_account_id],
    );
    if (shared.rows.length) {
      await finish("skipped_shared");
      out.skipped++;
      continue;
    }
    try {
      await deps.zernio.disconnectAccount(r.external_account_id);
      await finish("done");
      out.done++;
      deps.log.info("zernio account disconnected", { queue_id: r.id });
    } catch (e) {
      const status = (e as { status?: number }).status;
      if (status === 404) {
        await finish("done", "already disconnected (404)");
        out.done++;
        continue;
      }
      const attempts = r.attempts + 1;
      const msg = String((e as Error)?.message ?? e).slice(0, 500);
      if (attempts >= max) {
        await db.query(
          "update public.zernio_disconnect_queue set status = 'failed', attempts = $2, last_error = $3, finished_at = now() where id = $1",
          [r.id, attempts, msg],
        );
        await db.query("select app.raise_ops_alert('zernio_disconnect_failed', 'error', null, $1, $2::jsonb, $3)", [
          "Não foi possível desconectar uma conta na Zernio após várias tentativas. Desconecte manualmente no painel da Zernio.",
          JSON.stringify({ queue_id: r.id, attempts, http_status: status ?? null }),
          `zernio_disconnect_failed:${r.id}`,
        ]);
        out.failed++;
        deps.log.error("zernio disconnect failed", { queue_id: r.id, attempts, status });
      } else {
        await db.query(
          "update public.zernio_disconnect_queue set attempts = $2, last_error = $3, next_attempt_at = now() + make_interval(mins => $4) where id = $1",
          [r.id, attempts, msg, zernioDisconnectBackoffMinutes(attempts)],
        );
        out.retried++;
        deps.log.warn("zernio disconnect retry", { queue_id: r.id, attempts, status });
      }
    }
  }
  return out;
}
