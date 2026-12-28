/**
 * Cliente REST mínimo da API da Zernio (https://zernio.com/llms.txt, OpenAPI 3.1 em
 * https://zernio.com/openapi.yaml; consultados em 2026-11-21).
 *
 * - Base: https://zernio.com/api/v1 · Autenticação: `Authorization: Bearer <ZERNIO_API_KEY>`.
 * - Somente servidor: a chave vem de ZERNIO_API_KEY e nunca aparece em mensagens de erro ou logs.
 * - Fluxo inicial (llms.txt, "First Time Setup"): perfil → link de conexão → contas conectadas.
 *
 * REST em vez do SDK @zernio/node: o worker roda em Deno (Edge Function) e o SDK é 0.x com
 * publicações quase diárias; o cliente enxuto segue o mesmo padrão dos conectores da Meta.
 */

export const ZERNIO_BASE_URL = "https://zernio.com/api/v1";

/** Plataformas de publicação aceitas por GET /v1/connect/{platform} que o Zellon AI usa. */
export const ZERNIO_SOCIAL_PLATFORMS = ["instagram", "facebook", "tiktok", "youtube"] as const;
export type ZernioPlatform = (typeof ZERNIO_SOCIAL_PLATFORMS)[number];

export type ZernioProfile = {
  _id: string;
  name: string;
  description?: string;
  externalId?: string | null;
  isDefault?: boolean;
  accountCount?: number;
  createdAt?: string;
};

export type ZernioAccount = {
  _id: string;
  platform: string;
  profileId: string | { _id: string };
  username?: string;
  displayName?: string;
  isActive?: boolean;
  profilePicture?: string;
  /** Escopos concedidos na rede (ex.: instagram_business_manage_insights) e áreas pedidas na conexão. */
  permissions?: string[];
  scopeAreas?: string[];
};

/** Métricas de um post (GET /v1/metrics/posts). Valor ausente = null (a rede não informa). */
export type ZernioPostMetrics = Partial<
  Record<
    | "views" | "reach" | "impressions" | "likes" | "comments" | "shares" | "saves" | "engagement" | "engagementRate"
    | "follows" | "profileViews" | "averageWatchTime" | "totalWatchTime" | "skipRate" | "completionRate",
    number | null
  >
>;
export type ZernioPostMetricsRow = {
  postId: string | null;
  externalPostId: string | null;
  accountId: string;
  platform: string;
  platformPostId: string | null;
  platformPostUrl: string | null;
  publishedAt: string | null;
  lastSyncedAt: string | null;
  syncStatus: string | null;
  syncError: string | null;
  metrics: ZernioPostMetrics;
};
export type ZernioMetricsPage = { data: ZernioPostMetricsRow[]; pagination?: { nextCursor: string | null; hasMore: boolean }; meta?: { missingIds?: string[] } };

export type ZernioPostTarget = {
  platform: string;
  accountId: string | { _id: string };
  status?: string;
  platformPostId?: string;
  platformPostUrl?: string | null;
  publishedAt?: string;
  errorMessage?: string;
  errorCategory?: string;
  errorSource?: string;
};

export type ZernioPost = {
  _id: string;
  status: "draft" | "pending_approval" | "scheduled" | "publishing" | "published" | "partial" | "failed" | "cancelled" | string;
  externalId?: string | null;
  profileId?: string | { _id: string };
  platforms: ZernioPostTarget[];
  createdAt?: string;
};

export type CreatePostInput = {
  content?: string;
  mediaItems: { type: "video" | "image"; url: string }[];
  platforms: { platform: ZernioPlatform; accountId: string; platformSpecificData?: Record<string, unknown> }[];
  profileId?: string;
  publishNow?: boolean;
  scheduledFor?: string;
  timezone?: string;
  externalId?: string;
};

/** Normaliza campos que a API devolve como id ou como objeto populado. */
export const zernioId = (v: string | { _id: string } | undefined | null): string | null => (v == null ? null : typeof v === "string" ? v : v._id);

/** Erro da API. `type`/`code` são estáveis; `message` é texto humano (não ramificar por ele). */
export class ZernioApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly type: string | null,
    readonly code: string | null,
    readonly details: Record<string, unknown> | null,
    readonly requestId: string | null,
    readonly retryAfterSeconds: number | null,
  ) {
    super(message);
    this.name = "ZernioApiError";
  }

  /** 408/429/5xx e falhas de rede podem ser repetidas; 4xx de validação/permissão não. */
  get retryable(): boolean {
    return this.status === 0 || this.status === 408 || this.status === 429 || this.status >= 500;
  }
}

export type ZernioClientOptions = {
  apiKey: string;
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  /** Controle preventivo do limite por minuto (cabeçalhos X-RateLimit-* / RateLimit-*). `false` desliga. */
  rateLimit?: false | { maxWaitMs?: number; writeReserve?: number; now?: () => number; sleep?: (ms: number) => Promise<void> };
};

/**
 * Orçamento de requisições observado. A Zernio conta o limite POR WORKSPACE (não por chave nem por conta
 * conectada), em janela deslizante de 1 min, e devolve o saldo em cada resposta. Como todos os executores
 * leem o mesmo contador remoto, cada processo se ajusta pelo último saldo visto, sem coordenação extra.
 * Escritas (criar post) param antes das leituras: uma reserva de 10% fica para acompanhar o que já foi enviado.
 */
type Budget = { limit: number; remaining: number; resetAt: number };
const budgets = new Map<string, Budget>();
/** Só para testes. */
export const __resetZernioBudgets = () => budgets.clear();

type Query = Record<string, string | number | boolean | undefined | null>;

export class ZernioClient {
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;

  constructor(opts: ZernioClientOptions) {
    if (!opts.apiKey || !opts.apiKey.trim()) throw new Error("ZERNIO_API_KEY não configurada.");
    this.apiKey = opts.apiKey.trim();
    this.baseUrl = (opts.baseUrl ?? ZERNIO_BASE_URL).replace(/\/$/, "");
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.timeoutMs = opts.timeoutMs ?? 30_000;
    this.rate = opts.rateLimit === false ? null : {
      maxWaitMs: opts.rateLimit?.maxWaitMs ?? 3_000,
      writeReserve: opts.rateLimit?.writeReserve ?? 0.1,
      now: opts.rateLimit?.now ?? Date.now,
      sleep: opts.rateLimit?.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms))),
    };
    this.budgetKey = `${this.baseUrl}|${this.apiKey.slice(-6)}`;
  }

  private readonly rate: { maxWaitMs: number; writeReserve: number; now: () => number; sleep: (ms: number) => Promise<void> } | null;
  private readonly budgetKey: string;

  /** Saldo atual conhecido (diagnóstico/logs; nunca contém a chave). */
  rateBudget(): Budget | null {
    const b = budgets.get(this.budgetKey);
    return b ? { ...b } : null;
  }

  /** Antes de enviar: se o saldo acabou, espera a janela liberar (curto) ou recusa localmente com 429. */
  private async gate(method: string): Promise<void> {
    if (!this.rate) return;
    const b = budgets.get(this.budgetKey);
    if (!b) return;
    const now = this.rate.now();
    if (now >= b.resetAt) return;
    const reserve = method === "GET" ? 0 : Math.max(1, Math.ceil(b.limit * this.rate.writeReserve));
    if (b.remaining > reserve) {
      b.remaining -= 1; // reserva otimista: pedidos simultâneos do mesmo processo não estouram o saldo
      return;
    }
    const wait = b.resetAt - now;
    if (wait <= this.rate.maxWaitMs) {
      await this.rate.sleep(wait);
      return;
    }
    throw new ZernioApiError(
      `Limite de ${b.limit} requisições/min da Zernio quase atingido; nova tentativa após a janela liberar.`,
      429, "rate_limit_error", "rate_limited_local", { scope: "local", limit: b.limit, remaining: b.remaining }, null, Math.ceil(wait / 1000),
    );
  }

  private observe(res: Response) {
    if (!this.rate) return;
    const h = (n: string) => res.headers.get(`x-ratelimit-${n}`) ?? res.headers.get(`ratelimit-${n}`);
    const limit = Number(h("limit"));
    const remaining = Number(h("remaining"));
    const reset = Number(h("reset"));
    if (!Number.isFinite(limit) || limit <= 0 || !Number.isFinite(remaining) || h("remaining") === null) return;
    // Reset vem em segundos Unix; valores pequenos (< 1e9) seriam "segundos a partir de agora".
    const resetAt = Number.isFinite(reset) && reset > 0 ? (reset > 1e9 ? reset * 1000 : this.rate.now() + reset * 1000) : this.rate.now() + 60_000;
    budgets.set(this.budgetKey, { limit, remaining: Math.max(0, remaining), resetAt });
  }

  /** Lê a chave de ZERNIO_API_KEY (somente servidor). */
  static fromEnv(env: Record<string, string | undefined> = process.env, opts: Omit<ZernioClientOptions, "apiKey"> = {}): ZernioClient {
    const apiKey = env.ZERNIO_API_KEY;
    if (!apiKey) throw new Error("ZERNIO_API_KEY não configurada.");
    return new ZernioClient({ ...opts, apiKey });
  }

  async request<T>(method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", path: string, opts: { query?: Query; body?: unknown; idempotencyKey?: string } = {}): Promise<T> {
    const url = new URL(`${this.baseUrl}/${path.replace(/^\//, "")}`);
    for (const [k, v] of Object.entries(opts.query ?? {})) if (v !== undefined && v !== null) url.searchParams.set(k, String(v));
    const headers: Record<string, string> = { Authorization: `Bearer ${this.apiKey}`, Accept: "application/json" };
    if (opts.body !== undefined) headers["Content-Type"] = "application/json";
    if (opts.idempotencyKey) headers["Idempotency-Key"] = opts.idempotencyKey;

    await this.gate(method);
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), this.timeoutMs);
    let res: Response;
    try {
      res = await this.fetchImpl(url, { method, headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body), signal: ctrl.signal });
    } catch (e) {
      const timeout = (e as { name?: string })?.name === "AbortError";
      throw new ZernioApiError(timeout ? "Tempo esgotado ao chamar a Zernio." : "Falha de rede ao chamar a Zernio.", 0, timeout ? "timeout" : "network_error", null, null, null, null);
    } finally {
      clearTimeout(timer);
    }

    this.observe(res);
    const text = await res.text();
    let json: unknown = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      /* corpo não-JSON */
    }
    if (!res.ok) {
      type Body = { error?: unknown; message?: unknown; type?: unknown; code?: unknown; details?: unknown; requestId?: unknown };
      const top = (json && typeof json === "object" ? json : {}) as Body;
      // Dois formatos: { error: "texto", code, details } e o documentado na v2/guias
      // { error: { code, type, message, details, requestId } }. Campos do objeto aninhado têm prioridade.
      const inner = (top.error && typeof top.error === "object" ? top.error : {}) as Body;
      const pick = (k: keyof Body) => (inner[k] !== undefined ? inner[k] : top[k]);
      const msg = typeof top.error === "string" ? top.error : pick("message");
      const message = typeof msg === "string" ? msg : `HTTP ${res.status}`;
      const details = pick("details");
      const detailsObj = details && typeof details === "object" ? (details as Record<string, unknown>) : null;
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
        retryAfter,
      );
    }
    return json as T;
  }

  // ---------------------------------------------------------------- perfis

  async listProfiles(filter: { externalId?: string; name?: string } = {}): Promise<ZernioProfile[]> {
    const r = await this.request<{ profiles?: ZernioProfile[] }>("GET", "profiles", { query: filter });
    return r.profiles ?? [];
  }

  async createProfile(input: { name: string; description?: string; externalId?: string; color?: string }): Promise<ZernioProfile> {
    const r = await this.request<{ profile: ZernioProfile }>("POST", "profiles", { body: input });
    return r.profile;
  }

  /**
   * Remove um perfil. A Zernio recusa (400/409) perfil com conta ativa, então nunca apaga uma conexão viva.
   * Uso: só limpar o perfil VAZIO criado por uma tentativa de conexão abandonada.
   */
  async deleteProfile(profileId: string, idempotencyKey: string): Promise<void> {
    await this.request("DELETE", `profiles/${encodeURIComponent(profileId)}`, { idempotencyKey });
  }

  /**
   * Perfil idempotente por `externalId` (id do tenant no Zellon AI): procura, senão cria.
   * Corrida entre duas criações: a API responde 409 com details.existingProfileId — reaproveita.
   */
  async ensureProfile(input: { name: string; externalId: string; description?: string }): Promise<{ profile: ZernioProfile; created: boolean }> {
    const found = (await this.listProfiles({ externalId: input.externalId })).find((p) => p.externalId === input.externalId);
    if (found) return { profile: found, created: false };
    try {
      return { profile: await this.createProfile(input), created: true };
    } catch (e) {
      const existing = e instanceof ZernioApiError && e.status === 409 ? e.details?.existingProfileId : undefined;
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
  async getConnectUrl(platform: ZernioPlatform, profileId: string, opts: { redirectUrl?: string } = {}): Promise<{ authUrl: string; state?: string }> {
    if (!ZERNIO_SOCIAL_PLATFORMS.includes(platform)) throw new Error(`Plataforma não suportada: ${platform}`);
    const r = await this.request<{ authUrl: string; state?: string }>("GET", `connect/${platform}`, {
      query: { profileId, redirect_url: opts.redirectUrl },
    });
    if (!r?.authUrl) throw new ZernioApiError("Resposta da Zernio sem authUrl.", 502, "api_error", "missing_auth_url", null, null, null);
    return r;
  }

  async listAccounts(profileId?: string): Promise<ZernioAccount[]> {
    const r = await this.request<{ accounts?: ZernioAccount[] }>("GET", "accounts", { query: { profileId } });
    return r.accounts ?? [];
  }

  async disconnectAccount(accountId: string): Promise<void> {
    await this.request("DELETE", `accounts/${encodeURIComponent(accountId)}`);
  }

  async getAccount(accountId: string): Promise<ZernioAccount> {
    const r = await this.request<{ account: ZernioAccount }>("GET", `accounts/${encodeURIComponent(accountId)}`);
    return r.account;
  }

  /** Saúde de todas as contas (canPost, needsReconnect). Uma chamada para todas. */
  async accountsHealth(): Promise<{ accountId: string; canPost?: boolean; needsReconnect?: boolean; status?: string; tokenExpiresAt?: string | null }[]> {
    const r = await this.request<{ accounts?: { accountId: string; canPost?: boolean; needsReconnect?: boolean; status?: string; tokenExpiresAt?: string | null }[] }>("GET", "accounts/health");
    return r.accounts ?? [];
  }

  // ---------------------------------------------------------------- métricas

  /**
   * Métricas sincronizadas pela Zernio. Escopo: `postId` (até 100, separados por vírgula) OU `accountId`
   * (lista do período, paginada). Exige a área `analytics` na conexão da conta.
   */
  async listPostMetrics(q: { postId?: string[]; accountId?: string; fromDate?: string; toDate?: string; cursor?: string; limit?: number }): Promise<ZernioMetricsPage> {
    const query: Query = {
      postId: q.postId?.length ? q.postId.slice(0, 100).join(",") : undefined,
      accountId: q.accountId,
      fromDate: q.fromDate,
      toDate: q.toDate,
      cursor: q.cursor,
      limit: q.limit ? String(Math.min(100, q.limit)) : undefined,
    };
    const r = await this.request<ZernioMetricsPage>("GET", "metrics/posts", { query });
    return { data: r?.data ?? [], pagination: r?.pagination, meta: r?.meta };
  }

  // ---------------------------------------------------------------- posts

  /**
   * Cria o post. `idempotencyKey`: repetir com a mesma chave em 24 h devolve o post original
   * (HTTP 200) em vez de criar outro. 207 é 2xx mesmo com falha: decida por post.status.
   */
  async createPost(input: CreatePostInput, idempotencyKey: string): Promise<ZernioPost> {
    const r = await this.request<{ post: ZernioPost }>("POST", "posts", { body: input, idempotencyKey });
    if (!r?.post?._id) throw new ZernioApiError("Resposta da Zernio sem post.", 502, "api_error", "missing_post", null, null, null);
    return r.post;
  }

  async getPost(postId: string): Promise<ZernioPost> {
    const r = await this.request<{ post: ZernioPost }>("GET", `posts/${encodeURIComponent(postId)}`);
    return r.post;
  }

  /** Localiza o post pelo nosso identificador (GET /v1/posts?externalId=). */
  async findPostByExternalId(externalId: string): Promise<ZernioPost | null> {
    const r = await this.request<{ posts?: ZernioPost[] }>("GET", "posts", { query: { externalId, limit: 5, includeHidden: true } });
    return (r.posts ?? []).find((p) => p.externalId === externalId) ?? null;
  }

  /** Reexecuta só as plataformas que falharam (POST /v1/posts/{id}/retry). */
  async retryPost(postId: string): Promise<ZernioPost | null> {
    const r = await this.request<{ post?: ZernioPost }>("POST", `posts/${encodeURIComponent(postId)}/retry`);
    return r?.post ?? null;
  }
}

/** Garante que a chave nunca vaze em mensagens (ex.: um erro que ecoe o cabeçalho). */
function redact(message: string, key: string): string {
  return key ? message.split(key).join("[redacted]") : message;
}
