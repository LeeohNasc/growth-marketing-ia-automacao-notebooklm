import type { Db } from "../db";
import type { Logger } from "../log";

/** O que o processamento usa da Zernio (o ZernioClient real satisfaz esta interface). */
export type ZernioDisconnector = { disconnectAccount(accountId: string): Promise<void> };

export const ZERNIO_DISCONNECT_MAX_ATTEMPTS = 8;
/** Prazo da reivindicação: se o worker cair no meio, o pedido volta à fila depois disso. */
export const ZERNIO_DISCONNECT_LEASE_SECONDS = 120;
/** Espera entre tentativas: 1, 2, 4… minutos, até 6 h. */
export const zernioDisconnectBackoffMinutes = (attempts: number) => Math.min(2 ** Math.max(0, attempts - 1), 360);

type Row = { id: string; external_account_id: string; protected: boolean; attempts: number };
const ACTIVE_SAME_ACCOUNT = `exists (select 1 from public.social_accounts s
                                      where s.provider = 'zernio' and s.external_account_id = q.external_account_id
                                        and s.status <> 'disconnected')`;

/**
 * Processa a fila `zernio_disconnect_queue` (preenchida por gatilhos quando uma conta Zernio é removida,
 * desconectada ou some na exclusão de um workspace/usuário).
 *  - `enabled: false` → nenhuma chamada; os pedidos ficam pendentes (interruptor de implantação).
 *  - conta protegida → `skipped_protected`.
 *  - reivindicação ATÔMICA: um único UPDATE confere que nenhuma linha ativa usa a mesma conta e passa o pedido
 *    para `in_progress` com prazo. Se houver linha ativa → `skipped_shared`. Ciclos concorrentes não repetem.
 *  - sucesso ou 404 → `done`; se a conta foi reconectada DURANTE a chamada (reconnected_at ou linha ativa) →
 *    `done_reconnected` + alerta (a chamada já enviada não pode ser desfeita).
 *  - erro → volta a `pending` com espera crescente; ao esgotar → `failed` + alerta.
 * Nunca registra tokens; o identificador da conta Zernio é um id opaco do provedor.
 */
export async function processZernioDisconnects(
  db: Db,
  deps: { zernio: ZernioDisconnector | null; log: Logger; enabled: boolean; batch?: number; maxAttempts?: number },
): Promise<{ done: number; skipped: number; retried: number; failed: number; raced: number }> {
  const out = { done: 0, skipped: 0, retried: 0, failed: 0, raced: 0 };
  if (!deps.enabled || !deps.zernio) return out;
  const max = deps.maxAttempts ?? ZERNIO_DISCONNECT_MAX_ATTEMPTS;

  // Reivindicações vencidas (worker caiu no meio): voltam à fila. Repetir é seguro (404 = concluído).
  await db.query(
    "update public.zernio_disconnect_queue set status = 'pending', claimed_until = null where status = 'in_progress' and claimed_until < now()",
  );
  const due = await db.query<Row>(
    `select id::text, external_account_id, protected, attempts from public.zernio_disconnect_queue
      where status = 'pending' and next_attempt_at <= now() order by next_attempt_at limit $1`,
    [deps.batch ?? 10],
  );

  for (const r of due.rows) {
    if (r.protected) {
      const p = await db.query("update public.zernio_disconnect_queue set status = 'skipped_protected', finished_at = now() where id = $1 and status = 'pending'", [r.id]);
      if (p.rowCount) out.skipped++;
      continue;
    }
    // Conferência e reivindicação no MESMO comando: entre "não há linha ativa" e "em andamento" não há janela.
    const claim = await db.query(
      `update public.zernio_disconnect_queue q
          set status = 'in_progress', claimed_until = now() + make_interval(secs => $2), reconnected_at = null
        where q.id = $1 and q.status = 'pending' and not ${ACTIVE_SAME_ACCOUNT}
        returning q.id`,
      [r.id, ZERNIO_DISCONNECT_LEASE_SECONDS],
    );
    if (!claim.rowCount) {
      // Ainda pendente → existe linha ativa com a mesma conta (compartilhada ou reconectada).
      const s = await db.query(
        `update public.zernio_disconnect_queue q set status = 'skipped_shared', finished_at = now()
          where q.id = $1 and q.status = 'pending' and ${ACTIVE_SAME_ACCOUNT}`,
        [r.id],
      );
      if (s.rowCount) out.skipped++;
      continue; // senão: outro ciclo pegou ou a reconexão cancelou
    }

    let callError: unknown = null;
    try {
      await deps.zernio.disconnectAccount(r.external_account_id);
    } catch (e) {
      callError = e;
    }
    const httpStatus = (callError as { status?: number } | null)?.status;

    if (!callError || httpStatus === 404) {
      const fin = await db.query<{ status: string }>(
        `update public.zernio_disconnect_queue q
            set status = case when q.reconnected_at is not null or ${ACTIVE_SAME_ACCOUNT} then 'done_reconnected' else 'done' end,
                finished_at = now(), claimed_until = null, last_error = $2
          where q.id = $1 and q.status = 'in_progress'
          returning q.status`,
        [r.id, httpStatus === 404 ? "already disconnected (404)" : null],
      );
      if (fin.rows[0]?.status === "done_reconnected") {
        out.raced++;
        await db.query("select app.raise_ops_alert('zernio_disconnect_race', 'warning', null, $1, $2::jsonb, $3)", [
          "Uma conta foi reconectada enquanto a desconexão na Zernio estava em andamento. Verifique a conta e reconecte se necessário.",
          JSON.stringify({ queue_id: r.id }),
          `zernio_disconnect_race:${r.id}`,
        ]);
        deps.log.warn("zernio disconnect raced with reconnection", { queue_id: r.id });
      } else {
        out.done++;
        deps.log.info("zernio account disconnected", { queue_id: r.id });
      }
      continue;
    }

    const attempts = r.attempts + 1;
    const msg = String((callError as Error)?.message ?? callError).slice(0, 500);
    if (attempts >= max) {
      await db.query(
        "update public.zernio_disconnect_queue set status = 'failed', attempts = $2, last_error = $3, finished_at = now(), claimed_until = null where id = $1 and status = 'in_progress'",
        [r.id, attempts, msg],
      );
      await db.query("select app.raise_ops_alert('zernio_disconnect_failed', 'error', null, $1, $2::jsonb, $3)", [
        "Não foi possível desconectar uma conta na Zernio após várias tentativas. Desconecte manualmente no painel da Zernio.",
        JSON.stringify({ queue_id: r.id, attempts, http_status: httpStatus ?? null }),
        `zernio_disconnect_failed:${r.id}`,
      ]);
      out.failed++;
      deps.log.error("zernio disconnect failed", { queue_id: r.id, attempts, status: httpStatus });
    } else {
      await db.query(
        `update public.zernio_disconnect_queue
            set status = 'pending', attempts = $2, last_error = $3, claimed_until = null,
                next_attempt_at = now() + make_interval(mins => $4)
          where id = $1 and status = 'in_progress'`,
        [r.id, attempts, msg, zernioDisconnectBackoffMinutes(attempts)],
      );
      out.retried++;
      deps.log.warn("zernio disconnect retry", { queue_id: r.id, attempts, status: httpStatus });
    }
  }
  return out;
}
