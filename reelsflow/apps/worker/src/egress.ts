import type { Db } from "./db";
import type { StorageAdapter } from "./storage";

const PATH = /^([0-9a-f-]{36})\/([0-9a-f-]{36})\//i;

/**
 * URL de leitura para plataformas (Zernio/Meta) baixarem o vídeo, registrando o tráfego de saída (migration 53).
 * Publicação NUNCA é bloqueada por egress: se o registro falhar ou o limite estiver cheio, só registra no log.
 */
export function mediaUrlWithEgress(db: Db, storage: StorageAdapter, log: { warn(msg: string, data?: object): void }) {
  return async (objectPath: string, ttl?: number) => {
    const m = PATH.exec(objectPath);
    if (m) {
      try {
        const { rows } = await db.query<{ r: { ok?: boolean; reason?: string } }>(
          "select app.egress_account($1::uuid, array[$2::uuid], 'publish', 'server') r",
          [m[1], m[2]],
        );
        if (rows[0]?.r && rows[0].r.ok === false) log.warn("egress over limit (publishing continues)", { reason: rows[0].r.reason });
      } catch (e) {
        log.warn("egress record failed (publishing continues)", { error: String(e).slice(0, 200) });
      }
    }
    return storage.signedUrl(objectPath, ttl ?? 2 * 3600);
  };
}
