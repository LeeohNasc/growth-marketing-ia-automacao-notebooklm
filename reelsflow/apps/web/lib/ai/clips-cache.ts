import "server-only";

// Idempotência da análise de cortes: o MESMO pedido (usuário, workspace, mídia, alvo, idioma, trechos) dentro de 10 min
// devolve o resultado já pago, sem nova chamada nem nova cota; pedidos iguais SIMULTÂNEOS (clique duplo, duas abas)
// compartilham a mesma execução. Por instância do servidor; o usuário entra na chave (nunca compartilhado entre pessoas).
const TTL_MS = 10 * 60_000;
const MAX_ENTRIES = 500;
const done = new Map<string, { at: number; value: unknown }>();
const inflight = new Map<string, Promise<unknown>>();

export const clipsCache = {
  get(key: string): unknown {
    const hit = done.get(key);
    if (!hit) return undefined;
    if (Date.now() - hit.at > TTL_MS) {
      done.delete(key);
      return undefined;
    }
    return hit.value;
  },
  set(key: string, value: unknown) {
    if (done.size >= MAX_ENTRIES) done.delete(done.keys().next().value as string);
    done.set(key, { at: Date.now(), value });
  },
  inflight,
  /** Só para testes. */
  reset() {
    done.clear();
    inflight.clear();
  },
};
