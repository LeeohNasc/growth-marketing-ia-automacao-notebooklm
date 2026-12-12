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
    const text = await res.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
    }
    if (!res.ok) {
      const e = json && typeof json === "object" ? json : {};
      const nested = e.error && typeof e.error === "object" ? e.error.message : void 0;
      const message = typeof e.error === "string" ? e.error : typeof nested === "string" ? nested : typeof e.message === "string" ? e.message : `HTTP ${res.status}`;
      const retryAfter = Number(res.headers.get("retry-after"));
      throw new ZernioApiError(
        redact(message, this.apiKey),
        res.status,
        typeof e.type === "string" ? e.type : null,
        typeof e.code === "string" ? e.code : null,
        e.details && typeof e.details === "object" ? e.details : null,
        res.headers.get("x-request-id"),
        Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : null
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
