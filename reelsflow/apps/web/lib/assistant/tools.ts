import "server-only";
import { randomUUID } from "node:crypto";
import { tool } from "ai";
import { z } from "zod";
import {
  ASSISTANT_DESTINATION_KEYS,
  ASSISTANT_DESTINATIONS,
  BATCH_PERIODS,
  HELP_TOPIC_KEYS,
  HELP_TOPICS,
  destinationHref,
  findConflicts,
  type AssistantActionKind,
  type AssistantDestination,
  type HelpTopic,
} from "@reelsflow/domain";
import type { Json } from "@/lib/database.types";
import { FRIENDLY_ERRORS, REVIEW_REASONS } from "@/lib/labels";
import { previewBatchAction } from "@/app/w/[workspace]/create/batch/actions";
import { clip, localWhen, type AssistantCtx } from "./context";

/**
 * Ferramentas do Zellon Assistant (Groq Tool Calling). Regras de todas elas:
 * - rodam no servidor com a sessão do USUÁRIO (RLS) e o workspace já autorizado no contexto (nunca vindo do modelo);
 * - argumentos validados por esquema (tamanhos e quantidades limitados); IDs conferidos contra o workspace;
 * - devolvem só o necessário (campos e volume limitados), sem segredos nem dados de outros workspaces;
 * - consultas não alteram nada; ferramentas prepare_* só REGISTRAM uma proposta (ai_action_prepare) — a execução
 *   acontece apenas quando a pessoa confirma no cartão (rota /api/assistant/actions/[id]), nunca pelo modelo;
 * - erros viram mensagens seguras e ficam registrados sem conteúdo do usuário.
 */

const uuid = z.string().uuid();
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

const PROBLEM = ["failed_retryable", "failed_permanent", "needs_review", "uncertain"] as const;
const PENDING = ["scheduled", "queued", "preparing", "uploading", "processing_remote", "publishing"] as const;
const EDITABLE = ["draft", "scheduled", "needs_review", "failed_retryable", "failed_permanent"] as const;

const STATUS_PT: Record<string, string> = {
  draft: "planejada", scheduled: "agendada", queued: "na fila", preparing: "preparando", uploading: "enviando", processing_remote: "processando na rede",
  publishing: "publicando", published: "publicada", failed_retryable: "falhou (nova tentativa automática)", failed_permanent: "falhou",
  uncertain: "resultado incerto", needs_review: "precisa de revisão", cancelled: "cancelada",
};

export type PreparedAction = {
  id: string;
  hash: string;
  kind: AssistantActionKind;
  level: "B" | "C";
  expires_at: string;
  summary: ActionSummary;
};
export type ActionSummary = { title: string; lines: string[]; changes?: { label: string; before?: string; after?: string }[]; warnings?: string[] };

function fail(where: string, err: { code?: string } | null | undefined, message = "Não foi possível consultar agora.") {
  console.error("[assistant] ferramenta", { where, code: err?.code ?? "erro" });
  return { ok: false as const, error: message };
}

const PREPARE_REASON: Record<string, string> = {
  forbidden: "Seu papel neste workspace não permite essa ação.",
  too_many_pending: "Há muitas propostas aguardando confirmação. Confirme ou cancele as anteriores.",
};

export function buildTools(ctx: AssistantCtx) {
  const { supabase, workspace } = ctx;
  const wsId = workspace.id;
  const tz = workspace.timezone;

  async function names(accountIds: (string | null)[], mediaIds: (string | null)[]) {
    const acc = [...new Set(accountIds.filter(Boolean) as string[])].slice(0, 100);
    const med = [...new Set(mediaIds.filter(Boolean) as string[])].slice(0, 100);
    const [a, m] = await Promise.all([
      acc.length ? supabase.from("social_accounts").select("id, display_name, platform").eq("workspace_id", wsId).in("id", acc) : Promise.resolve({ data: [] }),
      med.length ? supabase.from("media_assets").select("id, name").eq("workspace_id", wsId).in("id", med) : Promise.resolve({ data: [] }),
    ]);
    const accounts = new Map((a.data ?? []).map((r) => [r.id, `${clip(r.display_name, 40)} (${r.platform === "mock" ? "simulada" : r.platform})`]));
    const media = new Map((m.data ?? []).map((r) => [r.id, clip(r.name, 60)]));
    return { accounts, media };
  }

  async function prepare(kind: AssistantActionKind, level: "B" | "C", params: Record<string, unknown>, summary: ActionSummary) {
    const { data, error } = await supabase.rpc("ai_action_prepare", {
      p_workspace: wsId,
      p_kind: kind,
      p_level: level,
      p_params: params as Json,
      p_summary: summary as unknown as Json,
    });
    if (error) return fail(`prepare:${kind}`, error, "Não foi possível preparar a ação.");
    const r = data as { ok: boolean; id?: string; hash?: string; level?: "B" | "C"; expires_at?: string; reason?: string };
    if (!r.ok) return { ok: false as const, error: PREPARE_REASON[r.reason ?? ""] ?? "Ação não permitida." };
    const action: PreparedAction = { id: r.id!, hash: r.hash!, kind, level: r.level!, expires_at: r.expires_at!, summary };
    return {
      ok: true as const,
      needs_confirmation: true,
      executed: false,
      note:
        level === "C"
          ? "NADA foi executado. A pessoa precisa digitar CONFIRMAR no cartão para executar (ação com efeito real)."
          : "NADA foi executado. A pessoa precisa confirmar no cartão para executar.",
      action,
    };
  }

  async function jobsOfWorkspace(ids: string[]) {
    const { data, error } = await supabase
      .from("publication_jobs")
      .select("id, status, scheduled_at, social_account_id, media_asset_id, caption_override, campaign_id, local_date, local_time")
      .eq("workspace_id", wsId)
      .in("id", ids);
    return { jobs: data ?? [], error };
  }

  // --------------------------------------------------------------------------------------------------------------
  // V1/V2 — consultas (nível A: automáticas, só leitura)
  // --------------------------------------------------------------------------------------------------------------

  const read = {
    get_help: tool({
      description: "Explica como uma área do Zellon AI funciona (fonte oficial do produto). Use antes de responder dúvidas de uso.",
      inputSchema: z.object({ topic: z.enum(HELP_TOPIC_KEYS as [HelpTopic, ...HelpTopic[]]) }),
      execute: async ({ topic }) => ({ ok: true, topic, text: HELP_TOPICS[topic] }),
    }),

    navigate: tool({
      description: "Abre uma tela interna do Zellon AI para a pessoa (somente destinos da lista).",
      inputSchema: z.object({ destination: z.enum(ASSISTANT_DESTINATION_KEYS as [AssistantDestination, ...AssistantDestination[]]) }),
      execute: async ({ destination }) => ({ ok: true, href: destinationHref(workspace.slug, destination), label: ASSISTANT_DESTINATIONS[destination].label }),
    }),

    get_connections: tool({
      description: "Contas de redes sociais do workspace: estado da conexão, pausa, expiração e por que uma conta não pode publicar.",
      inputSchema: z.object({}),
      execute: async () => {
        const { data, error } = await supabase
          .from("social_accounts")
          .select("id, platform, display_name, status, paused, token_expires_at, provider")
          .eq("workspace_id", wsId)
          .order("created_at")
          .limit(30);
        if (error) return fail("connections", error);
        const soon = Date.now() + 7 * 86_400_000;
        const accounts = (data ?? []).map((a) => {
          const problems: string[] = [];
          if (a.status === "needs_reauth") problems.push("Autorização expirada: reconectar em Contas conectadas (administrador).");
          if (a.status === "disconnected") problems.push("Desconectada: não publica até ser conectada de novo.");
          if (a.paused) problems.push("Pausada no Zellon AI: publicações desta conta não saem até retomar.");
          if (a.status === "active" && a.token_expires_at && Date.parse(a.token_expires_at) < soon)
            problems.push(`Autorização vence em ${localWhen(a.token_expires_at, tz)}; reconecte antes para não interromper.`);
          return {
            id: a.id,
            name: clip(a.display_name, 60),
            network: a.platform === "mock" ? "simulada (teste, não publica de verdade)" : a.platform,
            status: a.status === "active" ? "conectada" : a.status === "needs_reauth" ? "autorização expirada" : "desconectada",
            paused: a.paused,
            can_publish: a.status === "active" && !a.paused,
            problems,
          };
        });
        return { ok: true, total: accounts.length, accounts, note: accounts.length ? undefined : "Nenhuma conta conectada neste workspace." };
      },
    }),

    get_campaigns: tool({
      description: "Campanhas e lotes do workspace com estado, contagem de publicações por situação e pendências (incompletas, com falhas, aguardando aprovação).",
      inputSchema: z.object({ status: z.enum(["draft", "active", "paused", "completed", "archived"]).optional(), limit: z.number().int().min(1).max(10).default(8) }),
      execute: async ({ status, limit }) => {
        let q = supabase.from("campaigns").select("id, name, status, editorial_status, start_date, end_date").eq("workspace_id", wsId);
        if (status) q = q.eq("status", status);
        else q = q.neq("status", "archived");
        const { data, error } = await q.order("updated_at", { ascending: false }).limit(limit);
        if (error) return fail("campaigns", error);
        const ids = (data ?? []).map((c) => c.id);
        const { data: jobs } = ids.length
          ? await supabase.from("publication_jobs").select("campaign_id, status").eq("workspace_id", wsId).in("campaign_id", ids).limit(3000)
          : { data: [] as { campaign_id: string | null; status: string }[] };
        const by = new Map<string, Record<string, number>>();
        for (const j of jobs ?? []) {
          const m = by.get(j.campaign_id!) ?? {};
          m[j.status] = (m[j.status] ?? 0) + 1;
          by.set(j.campaign_id!, m);
        }
        const campaigns = (data ?? []).map((c) => {
          const counts = by.get(c.id) ?? {};
          const total = Object.values(counts).reduce((a, b) => a + b, 0);
          const issues: string[] = [];
          if (!total) issues.push("Sem publicações geradas (incompleta: faltam conteúdos prontos ou perfis).");
          const failed = (counts.failed_permanent ?? 0) + (counts.failed_retryable ?? 0);
          if (failed) issues.push(`${failed} publicação(ões) com falha.`);
          if (counts.needs_review || counts.uncertain) issues.push(`${(counts.needs_review ?? 0) + (counts.uncertain ?? 0)} precisam de revisão.`);
          if (c.status === "draft" && c.editorial_status === "planned" && total) issues.push("Planejada: aguarda aprovação de um administrador.");
          if (c.status === "draft" && c.editorial_status === "approved") issues.push("Aprovada, ainda não agendada.");
          return {
            id: c.id,
            name: clip(c.name, 80),
            status: c.status,
            editorial: c.editorial_status,
            period: `${c.start_date}${c.end_date ? ` → ${c.end_date}` : ""}`,
            publications: Object.fromEntries(Object.entries(counts).map(([k, v]) => [STATUS_PT[k] ?? k, v])),
            issues,
          };
        });
        return { ok: true, campaigns, total_listed: campaigns.length };
      },
    }),

    get_queue: tool({
      description: "Fila de publicações: pendentes, com erro ou em revisão, com tentativas e a explicação do erro registrada pelo sistema.",
      inputSchema: z.object({ filter: z.enum(["problems", "pending", "all"]).default("problems"), limit: z.number().int().min(1).max(15).default(10) }),
      execute: async ({ filter, limit }) => {
        let q = supabase
          .from("publication_jobs")
          .select("id, status, scheduled_at, attempt_count, max_attempts, last_error_class, last_error_message, review_reason, social_account_id, media_asset_id")
          .eq("workspace_id", wsId);
        if (filter === "problems") q = q.in("status", [...PROBLEM]).order("scheduled_at", { ascending: false });
        else if (filter === "pending") q = q.in("status", [...PENDING]).order("scheduled_at", { ascending: true });
        else q = q.neq("status", "cancelled").order("scheduled_at", { ascending: false });
        const { data, error } = await q.limit(limit);
        if (error) return fail("queue", error);
        const n = await names(
          (data ?? []).map((j) => j.social_account_id),
          (data ?? []).map((j) => j.media_asset_id),
        );
        const jobs = (data ?? []).map((j) => ({
          id: j.id,
          status: STATUS_PT[j.status] ?? j.status,
          status_code: j.status,
          when: localWhen(j.scheduled_at, tz),
          account: j.social_account_id ? (n.accounts.get(j.social_account_id) ?? "conta removida") : "conta removida",
          content: j.media_asset_id ? (n.media.get(j.media_asset_id) ?? "conteúdo removido") : "conteúdo removido",
          attempts: `${j.attempt_count}/${j.max_attempts}`,
          error_explained: j.last_error_class ? (FRIENDLY_ERRORS[j.last_error_class] ?? FRIENDLY_ERRORS.unknown) : undefined,
          error_detail: j.last_error_message ? clip(j.last_error_message, 160) : undefined,
          review_reason: j.review_reason ? (REVIEW_REASONS[j.review_reason] ?? j.review_reason) : undefined,
        }));
        return {
          ok: true,
          filter,
          jobs,
          note: "Status vem do banco. 'precisa de revisão'/'resultado incerto' significa que PODE já estar no ar: conferir na rede antes de tentar de novo.",
        };
      },
    }),

    get_job_attempts: tool({
      description: "Histórico de tentativas de UMA publicação (para diagnosticar um erro específico).",
      inputSchema: z.object({ job_id: uuid }),
      execute: async ({ job_id }) => {
        const { jobs } = await jobsOfWorkspace([job_id]);
        if (!jobs.length) return { ok: false, error: "Publicação não encontrada neste workspace." };
        const { data, error } = await supabase
          .from("publication_attempts")
          .select("attempt_no, kind, outcome, started_at, error_class, error_message, retry_after_seconds")
          .eq("workspace_id", wsId)
          .eq("job_id", job_id)
          .order("attempt_no", { ascending: false })
          .limit(10);
        if (error) return fail("attempts", error);
        return {
          ok: true,
          job: { id: job_id, status: STATUS_PT[jobs[0]!.status] ?? jobs[0]!.status, when: localWhen(jobs[0]!.scheduled_at, tz) },
          attempts: (data ?? []).map((a) => ({
            no: a.attempt_no,
            kind: a.kind,
            outcome: a.outcome,
            at: localWhen(a.started_at, tz),
            error_explained: a.error_class ? (FRIENDLY_ERRORS[a.error_class] ?? FRIENDLY_ERRORS.unknown) : undefined,
            error_detail: a.error_message ? clip(a.error_message, 160) : undefined,
            retry_after_s: a.retry_after_seconds ?? undefined,
          })),
        };
      },
    }),

    get_calendar: tool({
      description: "Próximas publicações (planejadas e agendadas) por dia no fuso do workspace, dias livres/cheios e conflitos de espaçamento por conta.",
      inputSchema: z.object({ days: z.number().int().min(1).max(31).default(7) }),
      execute: async ({ days }) => {
        const from = new Date();
        const to = new Date(Date.now() + days * 86_400_000);
        const [{ data, error }, { data: accs }] = await Promise.all([
          supabase
            .from("publication_jobs")
            .select("id, status, scheduled_at, social_account_id, media_asset_id")
            .eq("workspace_id", wsId)
            .in("status", ["draft", ...PENDING])
            .gte("scheduled_at", from.toISOString())
            .lt("scheduled_at", to.toISOString())
            .order("scheduled_at")
            .limit(300),
          supabase.from("social_accounts").select("id, min_spacing_minutes").eq("workspace_id", wsId).limit(100),
        ]);
        if (error) return fail("calendar", error);
        const list = data ?? [];
        const dayKey = (iso: string) => new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso));
        const perDay: Record<string, { planned: number; scheduled: number }> = {};
        for (let i = 0; i < days; i++) perDay[dayKey(new Date(Date.now() + i * 86_400_000).toISOString())] = { planned: 0, scheduled: 0 };
        for (const j of list) {
          const k = dayKey(j.scheduled_at);
          perDay[k] ??= { planned: 0, scheduled: 0 };
          if (j.status === "draft") perDay[k].planned++;
          else perDay[k].scheduled++;
        }
        const spacing = Object.fromEntries((accs ?? []).map((a) => [a.id, a.min_spacing_minutes]));
        const conflicts = findConflicts(
          list.filter((j) => j.social_account_id).map((j) => ({ id: j.id, accountId: j.social_account_id!, scheduledAt: j.scheduled_at })),
          spacing,
          10,
        );
        const next = list.slice(0, 12);
        const n = await names(
          [...next.map((j) => j.social_account_id), ...conflicts.map((c) => c.accountId)],
          next.map((j) => j.media_asset_id),
        );
        const entries = Object.entries(perDay).sort(([a], [b]) => a.localeCompare(b));
        return {
          ok: true,
          timezone: tz,
          total: list.length,
          truncated: list.length >= 300,
          per_day: entries.map(([day, v]) => ({ day, ...v })),
          free_days: entries.filter(([, v]) => !v.planned && !v.scheduled).map(([d]) => d),
          next: next.map((j) => ({
            id: j.id,
            when: localWhen(j.scheduled_at, tz),
            status: STATUS_PT[j.status] ?? j.status,
            account: j.social_account_id ? n.accounts.get(j.social_account_id) : undefined,
            content: j.media_asset_id ? n.media.get(j.media_asset_id) : undefined,
          })),
          conflicts: conflicts.map((c) => ({ account: n.accounts.get(c.accountId) ?? "conta", job_a: c.a, job_b: c.b, minutes_apart: c.minutes })),
        };
      },
    }),

    get_metrics: tool({
      description: "Resumo REAL de resultados: publicações (sucesso/falha) e métricas das redes no período, comparado ao período anterior. Não estima nada.",
      inputSchema: z.object({ days: z.union([z.literal(7), z.literal(30), z.literal(90)]).default(30) }),
      execute: async ({ days }) => {
        const now = Date.now();
        const cur = { from: new Date(now - days * 86_400_000).toISOString(), to: new Date(now).toISOString() };
        const prev = { from: new Date(now - 2 * days * 86_400_000).toISOString(), to: cur.from };
        const sums = async (p: { from: string; to: string }) => {
          const { data, error } = await supabase
            .from("social_posts")
            .select("views, reach, likes, comments, shares, saves, engagement_rate, platform")
            .eq("workspace_id", wsId)
            .neq("platform", "mock")
            .gte("published_at", p.from)
            .lt("published_at", p.to)
            .limit(2000);
          if (error) return null;
          const rows = data ?? [];
          const sum = (k: "views" | "reach" | "likes" | "comments" | "shares" | "saves") => {
            const vals = rows.map((r) => r[k]).filter((v): v is number => typeof v === "number");
            return vals.length ? vals.reduce((a, b) => a + b, 0) : null;
          };
          const rates = rows.map((r) => r.engagement_rate).filter((v): v is number => typeof v === "number");
          return {
            posts: rows.length,
            views: sum("views"),
            reach: sum("reach"),
            likes: sum("likes"),
            comments: sum("comments"),
            shares: sum("shares"),
            saves: sum("saves"),
            avg_engagement_rate: rates.length ? Math.round((rates.reduce((a, b) => a + b, 0) / rates.length) * 10000) / 10000 : null,
          };
        };
        const [a1, a2, s1, s2] = await Promise.all([
          supabase.rpc("publication_analytics", { p_workspace: wsId, p_from: cur.from, p_to: cur.to }),
          supabase.rpc("publication_analytics", { p_workspace: wsId, p_from: prev.from, p_to: prev.to }),
          sums(cur),
          sums(prev),
        ]);
        if (a1.error) return fail("metrics", a1.error);
        const op = (v: unknown) => {
          const o = (v ?? {}) as { published?: number; failed?: number; first_attempt_rate?: number | null; simulated?: number };
          return { published: o.published ?? 0, failed: o.failed ?? 0, first_attempt_rate: o.first_attempt_rate ?? null, simulated_excluded: o.simulated ?? 0 };
        };
        const enough = (s1?.posts ?? 0) >= 3;
        return {
          ok: true,
          period_days: days,
          operations: { current: op(a1.data), previous: op(a2.data) },
          network_metrics: { current: s1, previous: s2 },
          enough_data: enough,
          rules: enough
            ? "Compare apenas números presentes. Variação NÃO prova causa; apresente como hipótese."
            : "Dados insuficientes (menos de 3 posts com métricas no período). Diga isso e não tire conclusões.",
        };
      },
    }),

    get_library: tool({
      description: "Conteúdos PRONTOS da Biblioteca (para planejar campanhas e lotes).",
      inputSchema: z.object({ limit: z.number().int().min(1).max(30).default(15) }),
      execute: async ({ limit }) => {
        const { data, error } = await supabase
          .from("media_assets")
          .select("id, name, kind, duration_ms, default_caption, created_at")
          .eq("workspace_id", wsId)
          .eq("status", "ready")
          .is("deleted_at", null)
          .neq("kind", "audio")
          .order("created_at", { ascending: false })
          .limit(limit);
        if (error) return fail("library", error);
        return {
          ok: true,
          media: (data ?? []).map((m) => ({
            id: m.id,
            name: clip(m.name, 60),
            kind: m.kind === "image" ? "imagem" : "vídeo",
            seconds: m.duration_ms ? Math.round(m.duration_ms / 1000) : undefined,
            has_caption: Boolean(m.default_caption),
          })),
        };
      },
    }),
  };

  // --------------------------------------------------------------------------------------------------------------
  // V3 — propostas (níveis B e C): registram a operação exata e devolvem um cartão para a PESSOA confirmar
  // --------------------------------------------------------------------------------------------------------------

  const prepareEdit = {
    prepare_campaign: tool({
      description:
        "Prepara um lote/campanha PLANEJADO (não agenda nada) com conteúdos prontos, perfis e horários. Valida tudo e mostra a prévia; só é criado se a pessoa confirmar.",
      inputSchema: z.object({
        name: z.string().trim().min(1).max(120),
        media_ids: z.array(uuid).min(1).max(30),
        account_ids: z.array(uuid).min(1).max(10),
        start_date: date,
        days: z.union([z.literal(7), z.literal(15), z.literal(30), z.literal(60), z.literal(90)]),
        weekdays: z.array(z.number().int().min(1).max(7)).min(1).max(7),
        times: z.array(hhmm).min(1).max(6),
        spread: z.enum(["even", "sequential"]).default("even"),
        captions: z.array(z.object({ media_id: uuid, caption: z.string().max(2200) })).max(30).optional(),
      }),
      execute: async (a) => {
        if (!(BATCH_PERIODS as readonly number[]).includes(a.days)) return { ok: false, error: "Período inválido." };
        const requestId = randomUUID();
        const input = {
          slug: workspace.slug,
          requestId,
          name: a.name,
          mediaIds: [...new Set(a.media_ids)],
          order: "manual" as const,
          accountIds: [...new Set(a.account_ids)],
          startDate: a.start_date,
          days: a.days,
          weekdays: [...new Set(a.weekdays)].sort(),
          times: [...new Set(a.times)].sort(),
          timezone: tz,
          spread: a.spread,
        };
        const preview = await previewBatchAction(input);
        if (!preview.ok) return { ok: false, error: preview.message };
        const captions = (a.captions ?? []).filter((c) => input.mediaIds.includes(c.media_id)).map((c) => ({ media_id: c.media_id, caption: c.caption.trim() }));
        const conflicts = preview.items.filter((i) => i.conflicts.length).length;
        const summary: ActionSummary = {
          title: `Criar o lote planejado “${clip(a.name, 60)}”`,
          lines: [
            `${preview.publications} publicação(ões) PLANEJADAS de ${input.startDate} a ${preview.endDate} (fuso ${tz}).`,
            `${input.mediaIds.length} conteúdo(s) · ${input.accountIds.length} perfil(is) · horários ${input.times.join(", ")}.`,
            ...preview.items.slice(0, 6).map((i) => `${i.localDate} ${i.localTime} — ${clip(i.name, 50)}`),
            ...(preview.items.length > 6 ? [`… e mais ${preview.items.length - 6}.`] : []),
            ...(captions.length ? [`Legendas próprias para ${captions.length} conteúdo(s).`] : []),
            "Nada vai ao ar: um administrador ainda precisa aprovar e agendar.",
          ],
          warnings: [
            ...(conflicts ? [`${conflicts} horário(s) com conflito de espaçamento na mesma conta.`] : []),
            ...(preview.skipped.length ? [`${preview.skipped.length} combinação(ões) ignorada(s) (formato incompatível ou sem horário).`] : []),
          ],
        };
        return prepare("create_campaign", "B", { ...input, captions }, summary);
      },
    }),

    prepare_caption_updates: tool({
      description: "Prepara a troca de legenda de publicações existentes (até 20), mostrando antes e depois. Só altera se a pessoa confirmar.",
      inputSchema: z.object({ items: z.array(z.object({ job_id: uuid, caption: z.string().trim().min(1).max(2200) })).min(1).max(20) }),
      execute: async ({ items }) => {
        const uniq = [...new Map(items.map((i) => [i.job_id, i])).values()];
        const { jobs, error } = await jobsOfWorkspace(uniq.map((i) => i.job_id));
        if (error) return fail("prepare_captions", error);
        const byId = new Map(jobs.map((j) => [j.id, j]));
        const ok = uniq.filter((i) => byId.has(i.job_id) && (EDITABLE as readonly string[]).includes(byId.get(i.job_id)!.status));
        const rejected = uniq.length - ok.length;
        if (!ok.length) return { ok: false, error: "Nenhuma dessas publicações pode ser editada (não existem neste workspace, já saíram ou foram canceladas)." };
        const summary: ActionSummary = {
          title: `Atualizar a legenda de ${ok.length} publicação(ões)`,
          lines: [`Só a legenda muda; horário, conta e conteúdo continuam iguais.`],
          changes: ok.map((i) => {
            const j = byId.get(i.job_id)!;
            return { label: `${localWhen(j.scheduled_at, tz)} · ${STATUS_PT[j.status]}`, before: clip(j.caption_override ?? "(legenda padrão)", 80), after: clip(i.caption, 80) };
          }),
          warnings: rejected ? [`${rejected} item(ns) ignorado(s): não editáveis ou de outro workspace.`] : [],
        };
        return prepare("update_captions", "B", { items: ok }, summary);
      },
    }),

    prepare_reschedule: tool({
      description:
        "Prepara a mudança de data/horário (no fuso do workspace) de até 20 publicações. Publicações já agendadas exigem confirmação reforçada. Só altera se a pessoa confirmar.",
      inputSchema: z.object({ items: z.array(z.object({ job_id: uuid, date, time: hhmm })).min(1).max(20) }),
      execute: async ({ items }) => {
        const uniq = [...new Map(items.map((i) => [i.job_id, i])).values()];
        const { jobs, error } = await jobsOfWorkspace(uniq.map((i) => i.job_id));
        if (error) return fail("prepare_reschedule", error);
        const byId = new Map(jobs.map((j) => [j.id, j]));
        const ok = uniq.filter((i) => byId.has(i.job_id) && ["draft", "scheduled", "needs_review", "failed_retryable", "failed_permanent"].includes(byId.get(i.job_id)!.status));
        if (!ok.length) return { ok: false, error: "Nenhuma dessas publicações pode ser reagendada (em andamento, concluída, cancelada ou de outro workspace)." };
        const touchesLive = ok.some((i) => byId.get(i.job_id)!.status !== "draft");
        const level: "B" | "C" = touchesLive || ok.length > 5 ? "C" : "B";
        const summary: ActionSummary = {
          title: `Reagendar ${ok.length} publicação(ões)`,
          lines: [`Horários no fuso ${tz}. Conflitos de espaçamento bloqueiam o item (nada é forçado).`],
          changes: ok.map((i) => {
            const j = byId.get(i.job_id)!;
            return { label: STATUS_PT[j.status] ?? j.status, before: `${j.local_date} ${j.local_time.slice(0, 5)}`, after: `${i.date} ${i.time}` };
          }),
          warnings: [
            ...(touchesLive ? ["Inclui publicações já agendadas ou com falha: muda quando elas vão ao ar."] : []),
            ...(uniq.length > ok.length ? [`${uniq.length - ok.length} item(ns) ignorado(s).`] : []),
          ],
        };
        return prepare("reschedule", level, { items: ok }, summary);
      },
    }),

    prepare_campaign_status: tool({
      description: "Prepara pausar, retomar ou arquivar uma campanha. Retomar e arquivar exigem confirmação reforçada de um administrador.",
      inputSchema: z.object({ campaign_id: uuid, action: z.enum(["pause", "resume", "archive"]) }),
      execute: async ({ campaign_id, action }) => {
        const { data: c, error } = await supabase.from("campaigns").select("id, name, status").eq("workspace_id", wsId).eq("id", campaign_id).maybeSingle();
        if (error) return fail("prepare_status", error);
        if (!c) return { ok: false, error: "Campanha não encontrada neste workspace." };
        const allowed = { pause: ["active"], resume: ["paused"], archive: ["draft", "active", "paused", "completed"] }[action];
        if (!allowed.includes(c.status)) return { ok: false, error: `A campanha está “${c.status}”; essa ação não se aplica.` };
        const kind = `campaign_${action}` as AssistantActionKind;
        const verb = { pause: "Pausar", resume: "Retomar", archive: "Arquivar" }[action];
        const summary: ActionSummary = {
          title: `${verb} a campanha “${clip(c.name, 60)}”`,
          lines: [
            action === "pause"
              ? "As publicações futuras deixam de sair até a campanha ser retomada."
              : action === "resume"
                ? "As publicações futuras voltam a ser enviadas nos horários previstos."
                : "A campanha sai das listas ativas e as publicações futuras não acontecem.",
          ],
          changes: [{ label: "Estado", before: c.status, after: { pause: "paused", resume: "active", archive: "archived" }[action] }],
        };
        return prepare(kind, action === "pause" ? "B" : "C", { campaign_id, name: c.name }, summary);
      },
    }),
  };

  const prepareAdmin = {
    prepare_schedule_campaign: tool({
      description: "Prepara APROVAR e AGENDAR um conteúdo/lote planejado (as publicações passam a ir ao ar de verdade). Exige confirmação reforçada de administrador.",
      inputSchema: z.object({ campaign_id: uuid }),
      execute: async ({ campaign_id }) => {
        const { data: c, error } = await supabase.from("campaigns").select("id, name, status, editorial_status").eq("workspace_id", wsId).eq("id", campaign_id).maybeSingle();
        if (error) return fail("prepare_schedule", error);
        if (!c) return { ok: false, error: "Conteúdo não encontrado neste workspace." };
        if (c.status !== "draft") return { ok: false, error: "Este conteúdo já foi agendado ou encerrado." };
        const { data: jobs } = await supabase
          .from("publication_jobs")
          .select("id, scheduled_at, social_account_id")
          .eq("campaign_id", campaign_id)
          .eq("workspace_id", wsId)
          .eq("status", "draft")
          .order("scheduled_at")
          .limit(500);
        if (!jobs?.length) return { ok: false, error: "Não há publicações planejadas para agendar." };
        const { data: accs } = await supabase
          .from("social_accounts")
          .select("id, display_name, status, paused")
          .eq("workspace_id", wsId)
          .in("id", [...new Set(jobs.map((j) => j.social_account_id).filter(Boolean) as string[])]);
        const blocked = (accs ?? []).filter((a) => a.status !== "active" || a.paused).map((a) => clip(a.display_name, 40));
        const past = jobs.filter((j) => Date.parse(j.scheduled_at) < Date.now() + 2 * 60_000).length;
        const summary: ActionSummary = {
          title: `Aprovar e agendar “${clip(c.name, 60)}”`,
          lines: [
            `${jobs.length} publicação(ões) passam a ir ao ar de verdade, a partir de ${localWhen(jobs[0]!.scheduled_at, tz)}.`,
            "Os horários aprovados são mantidos exatamente.",
          ],
          warnings: [
            ...(blocked.length ? [`Conta(s) sem condições de publicar agora: ${blocked.join(", ")}. Essas publicações vão falhar até a reconexão.`] : []),
            ...(past ? [`${past} horário(s) já passaram: irão para revisão, não saem atrasadas.`] : []),
          ],
        };
        return prepare("schedule_campaign", "C", { campaign_id, name: c.name, publications: jobs.length }, summary);
      },
    }),

    prepare_retry_jobs: tool({
      description: "Prepara 'Tentar novamente' para publicações com falha ou em revisão (até 20): reagenda para daqui a 3 minutos. Exige confirmação reforçada.",
      inputSchema: z.object({ job_ids: z.array(uuid).min(1).max(20) }),
      execute: async ({ job_ids }) => {
        const { jobs, error } = await jobsOfWorkspace([...new Set(job_ids)]);
        if (error) return fail("prepare_retry", error);
        const ok = jobs.filter((j) => ["failed_permanent", "failed_retryable", "needs_review"].includes(j.status));
        if (!ok.length) return { ok: false, error: "Nenhuma dessas publicações está com falha ou em revisão." };
        const review = ok.filter((j) => j.status === "needs_review").length;
        const summary: ActionSummary = {
          title: `Tentar publicar de novo ${ok.length} publicação(ões)`,
          lines: ["Elas serão reenviadas daqui a cerca de 3 minutos, de verdade, nas contas conectadas."],
          changes: ok.map((j) => ({ label: localWhen(j.scheduled_at, tz), before: STATUS_PT[j.status], after: "agendada (+3 min)" })),
          warnings: review ? [`${review} estão em revisão e PODEM já estar no ar: confira na rede antes para não duplicar.`] : [],
        };
        return prepare("retry_jobs", "C", { job_ids: ok.map((j) => j.id) }, summary);
      },
    }),

    prepare_cancel_jobs: tool({
      description: "Prepara o cancelamento de publicações (até 50). Irreversível: exige confirmação reforçada.",
      inputSchema: z.object({ job_ids: z.array(uuid).min(1).max(50) }),
      execute: async ({ job_ids }) => {
        const { jobs, error } = await jobsOfWorkspace([...new Set(job_ids)]);
        if (error) return fail("prepare_cancel", error);
        const ok = jobs.filter((j) => ["draft", "scheduled", "failed_retryable", "failed_permanent", "needs_review"].includes(j.status));
        if (!ok.length) return { ok: false, error: "Nenhuma dessas publicações pode ser cancelada (em andamento, concluída ou de outro workspace)." };
        const summary: ActionSummary = {
          title: `Cancelar ${ok.length} publicação(ões)`,
          lines: ["Publicações canceladas não vão ao ar e não podem ser reativadas."],
          changes: ok.slice(0, 20).map((j) => ({ label: localWhen(j.scheduled_at, tz), before: STATUS_PT[j.status], after: "cancelada" })),
        };
        return prepare("cancel_jobs", "C", { job_ids: ok.map((j) => j.id) }, summary);
      },
    }),
  };

  return {
    ...read,
    ...(ctx.canEdit ? prepareEdit : {}),
    ...(ctx.isAdmin ? prepareAdmin : {}),
  };
}

export type AssistantTools = ReturnType<typeof buildTools>;
