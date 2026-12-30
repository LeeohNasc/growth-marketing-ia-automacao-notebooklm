// GERADO por apps/worker/scripts/build-zernio-connect.mjs — não editar.


// packages/connectors/src/zernio/client.ts
var ZERNIO_BASE_URL = "https://zernio.com/api/v1";
var ZERNIO_SOCIAL_PLATFORMS = ["instagram", "facebook", "tiktok", "youtube"];
var ZernioApiError = class extends Error {
  constructor(message, status, type, code, details, requestId, retryAfterSeconds) {
    super(message);
    this.status = status;
    this.type = type;
    this.code = code;
    this.details = details;
    this.requestId = requestId;
    this.retryAfterSeconds = retryAfterSeconds;
    this.name = "ZernioApiError";
  }
  status;
  type;
  code;
  details;
  requestId;
  retryAfterSeconds;
  /** 408/429/5xx e falhas de rede podem ser repetidas; 4xx de validação/permissão não. */
  get retryable() {
    return this.status === 0 || this.status === 408 || this.status === 429 || this.status >= 500;
  }
};
var budgets = /* @__PURE__ */ new Map();
var ZernioClient = class _ZernioClient {
  apiKey;
  baseUrl;
  fetchImpl;
  timeoutMs;
  constructor(opts) {
    if (!opts.apiKey || !opts.apiKey.trim()) throw new Error("ZERNIO_API_KEY n\xE3o configurada.");
    this.apiKey = opts.apiKey.trim();
    this.baseUrl = (opts.baseUrl ?? ZERNIO_BASE_URL).replace(/\/$/, "");
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.timeoutMs = opts.timeoutMs ?? 3e4;
    this.rate = opts.rateLimit === false ? null : {
      maxWaitMs: opts.rateLimit?.maxWaitMs ?? 3e3,
      writeReserve: opts.rateLimit?.writeReserve ?? 0.1,
      now: opts.rateLimit?.now ?? Date.now,
      sleep: opts.rateLimit?.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)))
    };
    this.budgetKey = `${this.baseUrl}|${this.apiKey.slice(-6)}`;
  }
  rate;
  budgetKey;
  /** Saldo atual conhecido (diagnóstico/logs; nunca contém a chave). */
  rateBudget() {
    const b = budgets.get(this.budgetKey);
    return b ? { ...b } : null;
  }
  /** Antes de enviar: se o saldo acabou, espera a janela liberar (curto) ou recusa localmente com 429. */
  async gate(method) {
    if (!this.rate) return;
    const b = budgets.get(this.budgetKey);
    if (!b) return;
    const now = this.rate.now();
    if (now >= b.resetAt) return;
    const reserve = method === "GET" ? 0 : Math.max(1, Math.ceil(b.limit * this.rate.writeReserve));
    if (b.remaining > reserve) {
      b.remaining -= 1;
      return;
    }
    const wait = b.resetAt - now;
    if (wait <= this.rate.maxWaitMs) {
      await this.rate.sleep(wait);
      return;
    }
    throw new ZernioApiError(
      `Limite de ${b.limit} requisi\xE7\xF5es/min da Zernio quase atingido; nova tentativa ap\xF3s a janela liberar.`,
      429,
      "rate_limit_error",
      "rate_limited_local",
      { scope: "local", limit: b.limit, remaining: b.remaining },
      null,
      Math.ceil(wait / 1e3)
    );
  }
  observe(res) {
    if (!this.rate) return;
    const h = (n) => res.headers.get(`x-ratelimit-${n}`) ?? res.headers.get(`ratelimit-${n}`);
    const limit = Number(h("limit"));
    const remaining = Number(h("remaining"));
    const reset = Number(h("reset"));
    if (!Number.isFinite(limit) || limit <= 0 || !Number.isFinite(remaining) || h("remaining") === null) return;
    const resetAt = Number.isFinite(reset) && reset > 0 ? reset > 1e9 ? reset * 1e3 : this.rate.now() + reset * 1e3 : this.rate.now() + 6e4;
    budgets.set(this.budgetKey, { limit, remaining: Math.max(0, remaining), resetAt });
  }
  /** Lê a chave de ZERNIO_API_KEY (somente servidor). */
  static fromEnv(env = process.env, opts = {}) {
    const apiKey = env.ZERNIO_API_KEY;
    if (!apiKey) throw new Error("ZERNIO_API_KEY n\xE3o configurada.");
    return new _ZernioClient({ ...opts, apiKey });
  }
  async request(method, path, opts = {}) {
    const url = new URL(`${this.baseUrl}/${path.replace(/^\//, "")}`);
    for (const [k, v] of Object.entries(opts.query ?? {})) if (v !== void 0 && v !== null) url.searchParams.set(k, String(v));
    const headers = { Authorization: `Bearer ${this.apiKey}`, Accept: "application/json" };
    if (opts.body !== void 0) headers["Content-Type"] = "application/json";
    if (opts.idempotencyKey) headers["Idempotency-Key"] = opts.idempotencyKey;
    await this.gate(method);
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), this.timeoutMs);
    let res;
    try {
      res = await this.fetchImpl(url, { method, headers, body: opts.body === void 0 ? void 0 : JSON.stringify(opts.body), signal: ctrl.signal });
    } catch (e) {
      const timeout = e?.name === "AbortError";
      throw new ZernioApiError(timeout ? "Tempo esgotado ao chamar a Zernio." : "Falha de rede ao chamar a Zernio.", 0, timeout ? "timeout" : "network_error", null, null, null, null);
    } finally {
      clearTimeout(timer);
    }
    this.observe(res);
    const text = await res.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
    }
    if (!res.ok) {
      const top = json && typeof json === "object" ? json : {};
      const inner = top.error && typeof top.error === "object" ? top.error : {};
      const pick = (k) => inner[k] !== void 0 ? inner[k] : top[k];
      const msg = typeof top.error === "string" ? top.error : pick("message");
      const message = typeof msg === "string" ? msg : `HTTP ${res.status}`;
      const details = pick("details");
      const detailsObj = details && typeof details === "object" ? details : null;
      const headerRetry = Number(res.headers.get("retry-after"));
      const bodyRetry = Number(detailsObj?.retryAfterSeconds);
      const retryAfter = Number.isFinite(headerRetry) && headerRetry > 0 ? headerRetry : Number.isFinite(bodyRetry) && bodyRetry > 0 ? bodyRetry : null;
      const type = pick("type");
      const code = pick("code");
      const reqId = pick("requestId");
      throw new ZernioApiError(
        redact(message, this.apiKey),
        res.status,
        typeof type === "string" ? type : null,
        typeof code === "string" ? code : null,
        detailsObj,
        res.headers.get("x-request-id") ?? (typeof reqId === "string" ? reqId : null),
        retryAfter
      );
    }
    return json;
  }
  // ---------------------------------------------------------------- perfis
  async listProfiles(filter = {}) {
    const r = await this.request("GET", "profiles", { query: filter });
    return r.profiles ?? [];
  }
  async createProfile(input) {
    const r = await this.request("POST", "profiles", { body: input });
    return r.profile;
  }
  /**
   * Remove um perfil. A Zernio recusa (400/409) perfil com conta ativa, então nunca apaga uma conexão viva.
   * Uso: só limpar o perfil VAZIO criado por uma tentativa de conexão abandonada.
   */
  async deleteProfile(profileId, idempotencyKey) {
    await this.request("DELETE", `profiles/${encodeURIComponent(profileId)}`, { idempotencyKey });
  }
  /**
   * Perfil idempotente por `externalId` (id do tenant no Zellon AI): procura, senão cria.
   * Corrida entre duas criações: a API responde 409 com details.existingProfileId — reaproveita.
   */
  async ensureProfile(input) {
    const found = (await this.listProfiles({ externalId: input.externalId })).find((p) => p.externalId === input.externalId);
    if (found) return { profile: found, created: false };
    try {
      return { profile: await this.createProfile(input), created: true };
    } catch (e) {
      const existing = e instanceof ZernioApiError && e.status === 409 ? e.details?.existingProfileId : void 0;
      if (typeof existing === "string") {
        const again = (await this.listProfiles({ externalId: input.externalId }))[0];
        return { profile: again ?? { _id: existing, name: input.name, externalId: input.externalId }, created: false };
      }
      throw e;
    }
  }
  // ---------------------------------------------------------------- conexão de contas
  /**
   * Link de autorização hospedado pela Zernio (GET /v1/connect/{platform}). O usuário abre o
   * `authUrl`, autoriza na rede social e volta para `redirectUrl` com
   * connected/profileId/accountId/username (ou error/error_message).
   */
  async getConnectUrl(platform, profileId, opts = {}) {
    if (!ZERNIO_SOCIAL_PLATFORMS.includes(platform)) throw new Error(`Plataforma n\xE3o suportada: ${platform}`);
    const r = await this.request("GET", `connect/${platform}`, {
      query: { profileId, redirect_url: opts.redirectUrl }
    });
    if (!r?.authUrl) throw new ZernioApiError("Resposta da Zernio sem authUrl.", 502, "api_error", "missing_auth_url", null, null, null);
    return r;
  }
  async listAccounts(profileId) {
    const r = await this.request("GET", "accounts", { query: { profileId } });
    return r.accounts ?? [];
  }
  async disconnectAccount(accountId) {
    await this.request("DELETE", `accounts/${encodeURIComponent(accountId)}`);
  }
  async getAccount(accountId) {
    const r = await this.request("GET", `accounts/${encodeURIComponent(accountId)}`);
    return r.account;
  }
  /** Saúde de todas as contas (canPost, needsReconnect). Uma chamada para todas. */
  async accountsHealth() {
    const r = await this.request("GET", "accounts/health");
    return r.accounts ?? [];
  }
  // ---------------------------------------------------------------- métricas
  /**
   * Métricas sincronizadas pela Zernio. Escopo: `postId` (até 100, separados por vírgula) OU `accountId`
   * (lista do período, paginada). Exige a área `analytics` na conexão da conta.
   */
  async listPostMetrics(q) {
    const query = {
      postId: q.postId?.length ? q.postId.slice(0, 100).join(",") : void 0,
      accountId: q.accountId,
      fromDate: q.fromDate,
      toDate: q.toDate,
      cursor: q.cursor,
      limit: q.limit ? String(Math.min(100, q.limit)) : void 0
    };
    const r = await this.request("GET", "metrics/posts", { query });
    return { data: r?.data ?? [], pagination: r?.pagination, meta: r?.meta };
  }
  // ---------------------------------------------------------------- posts
  /**
   * Cria o post. `idempotencyKey`: repetir com a mesma chave em 24 h devolve o post original
   * (HTTP 200) em vez de criar outro. 207 é 2xx mesmo com falha: decida por post.status.
   */
  async createPost(input, idempotencyKey) {
    const r = await this.request("POST", "posts", { body: input, idempotencyKey });
    if (!r?.post?._id) throw new ZernioApiError("Resposta da Zernio sem post.", 502, "api_error", "missing_post", null, null, null);
    return r.post;
  }
  async getPost(postId) {
    const r = await this.request("GET", `posts/${encodeURIComponent(postId)}`);
    return r.post;
  }
  /** Localiza o post pelo nosso identificador (GET /v1/posts?externalId=). */
  async findPostByExternalId(externalId) {
    const r = await this.request("GET", "posts", { query: { externalId, limit: 5, includeHidden: true } });
    return (r.posts ?? []).find((p) => p.externalId === externalId) ?? null;
  }
  /** Reexecuta só as plataformas que falharam (POST /v1/posts/{id}/retry). */
  async retryPost(postId) {
    const r = await this.request("POST", `posts/${encodeURIComponent(postId)}/retry`);
    return r?.post ?? null;
  }
};
function redact(message, key) {
  return key ? message.split(key).join("[redacted]") : message;
}

// packages/connectors/src/zernio/connect-flow.ts
function isZernioPlatform(p) {
  return typeof p === "string" && ZERNIO_SOCIAL_PLATFORMS.includes(p);
}
async function startZernioConnect(zernio, input) {
  if (!isZernioPlatform(input.platform)) throw new Error("unsupported_platform");
  const { profile } = await zernio.ensureProfile({
    externalId: input.workspace.id,
    name: input.workspace.name.slice(0, 100) || "Workspace",
    description: "Workspace do Zellon AI"
  });
  const { authUrl } = await zernio.getConnectUrl(input.platform, profile._id, { redirectUrl: input.redirectUrl });
  const url = new URL(authUrl);
  if (url.protocol !== "https:") throw new Error("insecure_auth_url");
  return { authUrl: url.toString(), profileId: profile._id };
}
var idOf = (v) => typeof v === "string" ? v : v._id;
async function finalizeZernioConnect(zernio, input) {
  const profile = (await zernio.listProfiles({ externalId: input.workspace.id })).find((p) => p.externalId === input.workspace.id);
  if (!profile) return { linked: [], skipped: 0, profileFound: false };
  const accounts = await zernio.listAccounts(profile._id);
  const linked = [];
  let skipped = 0;
  for (const a of accounts) {
    if (idOf(a.profileId) !== profile._id || !isZernioPlatform(a.platform) || a.isActive === false) {
      skipped++;
      continue;
    }
    const username = (a.username ?? "").replace(/^@/, "");
    const id = await input.link({
      accountId: a._id,
      profileId: profile._id,
      platform: a.platform,
      username,
      displayName: a.displayName ?? (username ? `@${username}` : a.platform),
      avatarUrl: a.profilePicture ?? null
    });
    linked.push({ id, platform: a.platform, username });
  }
  return { linked, skipped, profileFound: true };
}
export {
  ZernioApiError,
  ZernioClient,
  finalizeZernioConnect,
  isZernioPlatform,
  startZernioConnect
};
