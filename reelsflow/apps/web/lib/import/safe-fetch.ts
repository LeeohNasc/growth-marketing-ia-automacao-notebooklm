import "server-only";
import dns from "node:dns/promises";
import https from "node:https";
import type { IncomingMessage } from "node:http";
import type { LookupAddress } from "node:dns";
import { hopUrlError, isBlockedIp } from "@reelsflow/domain";

/**
 * GET protegido contra SSRF para o Smart Import.
 * - Só https na porta 443, sem credenciais nem IP literal (hopUrlError).
 * - O DNS é resolvido ANTES e todos os endereços precisam ser públicos (isBlockedIp); a conexão usa exatamente o
 *   endereço validado (lookup fixo), então uma troca de DNS entre a checagem e a conexão (rebinding) não muda o destino.
 *   O certificado TLS continua sendo verificado contra o nome original.
 * - Redirecionamentos seguidos à mão (no máximo 5), cada salto revalidado do zero.
 * - Sem agente compartilhado (nada de reaproveitar conexão para outro host) e sem cookies.
 */
export class ImportError extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

export type Resolver = (host: string) => Promise<LookupAddress[]>;
const systemResolver: Resolver = (host) => dns.lookup(host, { all: true, verbatim: true });

const UA = "ZellonImport/1.0 (+https://criaflow-demo.vercel.app)";

async function publicAddress(host: string, resolve: Resolver): Promise<LookupAddress> {
  let addrs: LookupAddress[];
  try {
    addrs = await resolve(host);
  } catch {
    throw new ImportError("dns_failed");
  }
  if (!addrs.length || addrs.some((a) => isBlockedIp(a.address))) throw new ImportError("blocked_address");
  return addrs[0]!;
}

export async function safeGet(
  rawUrl: string,
  opts: { signal?: AbortSignal; headers?: Record<string, string>; maxRedirects?: number; timeoutMs?: number; resolve?: Resolver } = {},
): Promise<{ res: IncomingMessage; url: URL }> {
  let url = new URL(rawUrl);
  const max = opts.maxRedirects ?? 5;
  for (let hop = 0; hop <= max; hop++) {
    const err = hopUrlError(url);
    if (err) throw new ImportError(hop === 0 ? err : "unsafe_redirect");
    const addr = await publicAddress(url.hostname, opts.resolve ?? systemResolver);
    const res = await new Promise<IncomingMessage>((resolve, reject) => {
      const req = https.request(
        url,
        {
          method: "GET",
          agent: false,
          headers: { "user-agent": UA, accept: "video/*,application/octet-stream;q=0.9,*/*;q=0.1", ...opts.headers },
          signal: opts.signal,
          timeout: opts.timeoutMs ?? 20_000,
          // conexão presa ao endereço já validado
          lookup: ((_h: string, o: { all?: boolean }, cb: (...a: unknown[]) => void) =>
            o?.all ? cb(null, [addr]) : cb(null, addr.address, addr.family)) as never,
        },
        resolve,
      );
      req.on("timeout", () => req.destroy(new ImportError("timeout")));
      req.on("error", (e) => reject(e instanceof ImportError ? e : (e as { name?: string }).name === "AbortError" ? new ImportError("cancelled") : new ImportError("connection_failed")));
      req.end();
    });
    const code = res.statusCode ?? 0;
    if ([301, 302, 303, 307, 308].includes(code)) {
      const loc = res.headers.location;
      res.resume();
      if (!loc) throw new ImportError("bad_redirect");
      try {
        url = new URL(loc, url);
      } catch {
        throw new ImportError("bad_redirect");
      }
      continue;
    }
    return { res, url };
  }
  throw new ImportError("too_many_redirects");
}

/** Lê o corpo com teto de bytes, tempo total e tempo ocioso; chama onChunk para progresso e cancelamento. */
export async function readLimited(
  res: IncomingMessage,
  maxBytes: number,
  opts: { deadline: number; idleMs?: number; onProgress?: (n: number) => Promise<void> | void } = { deadline: Date.now() + 240_000 },
): Promise<Buffer> {
  const declared = Number(res.headers["content-length"]);
  if (Number.isFinite(declared) && declared > maxBytes) {
    res.destroy();
    throw new ImportError("too_large");
  }
  res.setTimeout(opts.idleMs ?? 30_000, () => res.destroy(new ImportError("timeout")));
  const chunks: Buffer[] = [];
  let n = 0;
  try {
    for await (const c of res as AsyncIterable<Buffer>) {
      n += c.length;
      if (n > maxBytes) throw new ImportError("too_large");
      if (Date.now() > opts.deadline) throw new ImportError("timeout");
      chunks.push(c);
      await opts.onProgress?.(n);
    }
  } catch (e) {
    res.destroy();
    throw e instanceof ImportError ? e : new ImportError("connection_failed");
  }
  return Buffer.concat(chunks, n);
}

/** Lê só o começo do corpo (até n bytes) e fecha a conexão. */
export async function readHead(res: IncomingMessage, n: number, timeoutMs = 10_000): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let got = 0;
  const timer = setTimeout(() => res.destroy(), timeoutMs);
  try {
    for await (const c of res as AsyncIterable<Buffer>) {
      chunks.push(c);
      got += c.length;
      if (got >= n) break;
    }
  } catch {
    /* corpo parcial basta */
  } finally {
    clearTimeout(timer);
    res.destroy();
  }
  return Buffer.concat(chunks).subarray(0, n);
}
