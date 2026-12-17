import type { Metadata } from "next";
import { PageHeader } from "@/components/page-header";
import Link from "next/link";
import { Bell } from "lucide-react";
import { SubmitButton } from "@/components/form";
import { Card, CardContent } from "@/components/ui/card";
import { requireWorkspace } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";
import { EMAIL_NOTIFICATION_TYPES, NOTIFICATION_LABELS as TYPE_LABELS } from "@/lib/labels";
import { cn } from "@/lib/utils";
import { markAllReadAction, savePreferencesAction } from "./actions";

export const metadata: Metadata = { title: "Avisos" };


const PROBLEM_TYPES = new Set(["upload.failed", "publication.failed", "publication.late", "publication.needs_review", "account.disconnected", "account.token_expiring", "plan.limit_reached", "queue.low"]);
const FILTERS = [
  { key: "todas", label: "Todas" },
  { key: "nao-lidas", label: "Não lidas" },
  { key: "problemas", label: "Problemas" },
  { key: "sistema", label: "Sistema" },
] as const;
type FilterKey = (typeof FILTERS)[number]["key"];
/** Onde resolver cada tipo de aviso (só navegação; nenhuma ação é executada daqui). */
const ACTION: Record<string, { href: string; cta: string }> = {
  "publication.failed": { href: "queue", cta: "Abrir Publicações" },
  "publication.late": { href: "queue", cta: "Abrir Publicações" },
  "publication.needs_review": { href: "queue", cta: "Revisar" },
  "account.disconnected": { href: "accounts", cta: "Ver contas" },
  "account.token_expiring": { href: "accounts", cta: "Ver contas" },
  "upload.failed": { href: "library", cta: "Abrir Biblioteca" },
  "plan.limit_reached": { href: "billing", cta: "Ver plano" },
  "queue.low": { href: "create/quick", cta: "Criar publicação" },
  "system.worker_stalled": { href: "queue", cta: "Abrir Publicações" },
};
const matches = (f: FilterKey, n: { type: string; read_at: string | null }) =>
  f === "todas" ? true : f === "nao-lidas" ? !n.read_at : f === "problemas" ? PROBLEM_TYPES.has(n.type) : n.type.startsWith("system.");

export default async function NotificationsPage({ params, searchParams }: { params: Promise<{ workspace: string }>; searchParams: Promise<{ filtro?: string }> }) {
  const { workspace: slug } = await params;
  const sp = await searchParams;
  const filtro: FilterKey = FILTERS.some((f) => f.key === sp.filtro) ? (sp.filtro as FilterKey) : "todas";
  const { user, workspace } = await requireWorkspace(slug);
  const supabase = await createClient();
  const { data: items } = await supabase
    .from("notifications")
    .select("id, type, read_at, created_at, email_status, email_error")
    .eq("workspace_id", workspace.id)
    .eq("user_id", user.id)
    .order("created_at", { ascending: false })
    .limit(100);
  const hasUnread = (items ?? []).some((n) => !n.read_at);
  const { data: pref } = await supabase.from("notification_preferences").select("email_enabled, muted_types").eq("workspace_id", workspace.id).eq("user_id", user.id).maybeSingle();
  const emailOn = pref?.email_enabled ?? true;
  const muted = new Set(pref?.muted_types ?? []);
  // O envio depende de um provedor configurado no servidor; enquanto não houver, o banco registra o motivo.
  const providerMissing = (items ?? []).some((n) => n.email_error === "provider_not_configured");
  const EMAIL_NOTE: Record<string, string> = { sent: "e-mail enviado", failed: "e-mail não entregue", pending: "e-mail na fila" };
  const fmt = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: workspace.default_timezone });
  // Avisos repetidos (mesmo tipo no mesmo dia, no fuso do workspace) viram uma linha com contador; nada é apagado.
  const dayOf = new Intl.DateTimeFormat("en-CA", { timeZone: workspace.default_timezone });
  const groups: { key: string; items: NonNullable<typeof items> }[] = [];
  const byKey = new Map<string, (typeof groups)[number]>();
  const counts = Object.fromEntries(FILTERS.map((f) => [f.key, (items ?? []).filter((n) => matches(f.key, n)).length])) as Record<FilterKey, number>;
  for (const n of (items ?? []).filter((x) => matches(filtro, x))) {
    const key = `${n.type}|${dayOf.format(new Date(n.created_at))}`;
    const g = byKey.get(key);
    if (g) g.items.push(n);
    else {
      const ng = { key, items: [n] };
      byKey.set(key, ng);
      groups.push(ng);
    }
  }

  return (
    <div className="grid max-w-form gap-6">
      <PageHeader title="Início" description="Avisos do workspace: falhas, reconexões e o que mudou. Avisos repetidos no mesmo dia aparecem agrupados." />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <nav aria-label="Filtrar avisos" className="flex gap-1 overflow-x-auto rounded-xl border bg-muted/60 p-1" data-testid="notifications-filters">
          {FILTERS.map((f) => (
            <Link
              key={f.key}
              href={f.key === "todas" ? `/w/${slug}/notifications` : `/w/${slug}/notifications?filtro=${f.key}`}
              aria-current={filtro === f.key ? "page" : undefined}
              className={cn(
                "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg px-3 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                filtro === f.key ? "bg-card font-medium text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {f.label}
              <span className="rounded-full bg-background/80 px-1.5 text-xs tabular-nums">{counts[f.key]}</span>
            </Link>
          ))}
        </nav>
        {hasUnread && (
          <form action={markAllReadAction}>
            <input type="hidden" name="workspaceId" value={workspace.id} />
            <input type="hidden" name="slug" value={slug} />
            <SubmitButton variant="outline" size="sm" pendingText="Marcando…">
              Marcar todas como lidas
            </SubmitButton>
          </form>
        )}
      </div>
      {(items?.length ?? 0) > 0 && groups.length === 0 ? (
        <p className="rounded-xl border border-dashed bg-card p-8 text-center text-sm text-muted-foreground">Nenhum aviso neste filtro.</p>
      ) : (items?.length ?? 0) === 0 ? (
        <Card>
          <CardContent className="grid place-items-center gap-2 py-12 text-center">
            <Bell className="size-8 text-muted-foreground" aria-hidden />
            <p className="font-medium">Nenhuma notificação</p>
            <p className="max-w-sm text-sm text-muted-foreground">
              Avisos sobre uploads, campanhas, publicações e contas conectadas aparecerão aqui.
            </p>
          </CardContent>
        </Card>
      ) : (
        <ul className="divide-y rounded-xl border bg-card" data-testid="notifications-list">
          {groups.map((g) => {
            const n = g.items[0]!;
            const unread = g.items.filter((x) => !x.read_at).length;
            const label = TYPE_LABELS[n.type] ?? n.type;
            return (
              <li key={n.id} className="grid gap-1 px-4 py-3 text-sm" data-testid="notification-group">
                <div className="flex items-center gap-3">
                  <span className={cn("size-2 shrink-0 rounded-full", unread ? "bg-primary" : "bg-transparent")} aria-hidden="true" />
                  <span className="sr-only">{unread ? `${unread} não lida${unread === 1 ? "" : "s"}: ` : "Lida: "}</span>
                  <span className="flex-1">
                    {label}
                    {g.items.length > 1 && (
                      <span className="ml-2 rounded-full bg-muted px-2 py-0.5 text-xs font-medium tabular-nums text-muted-foreground" data-testid="notification-count">
                        {g.items.length} avisos
                      </span>
                    )}
                    {g.items.length === 1 && n.email_status && EMAIL_NOTE[n.email_status] && <span className="ml-2 text-xs text-muted-foreground">· {EMAIL_NOTE[n.email_status]}</span>}
                  </span>
                  <time dateTime={n.created_at} className="text-xs text-muted-foreground">
                    {g.items.length > 1 ? "último: " : ""}
                    {fmt.format(new Date(n.created_at))}
                  </time>
                  {ACTION[n.type] && (
                    <Link href={`/w/${slug}/${ACTION[n.type]!.href}`} className="hidden shrink-0 rounded-md px-2 py-1 text-xs font-medium text-primary-on-tint hover:bg-primary-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:inline-flex">
                      {ACTION[n.type]!.cta}
                    </Link>
                  )}
                </div>
                {ACTION[n.type] && (
                  <Link href={`/w/${slug}/${ACTION[n.type]!.href}`} className="ml-5 w-fit text-xs font-medium text-primary-on-tint underline-offset-2 hover:underline sm:hidden">
                    {ACTION[n.type]!.cta}
                  </Link>
                )}
                {g.items.length > 1 && (
                  <details className="pl-5 text-xs text-muted-foreground">
                    <summary className="cursor-pointer">Ver os {g.items.length} horários</summary>
                    <ul className="mt-1 grid gap-0.5">
                      {g.items.map((x) => (
                        <li key={x.id}>
                          <time dateTime={x.created_at}>{fmt.format(new Date(x.created_at))}</time>
                          {!x.read_at && " · não lida"}
                          {x.email_status && EMAIL_NOTE[x.email_status] && ` · ${EMAIL_NOTE[x.email_status]}`}
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <section aria-labelledby="prefs-title" className="grid gap-3 rounded-xl border bg-card p-4">
        <div>
          <h2 id="prefs-title" className="font-medium">Avisos por e-mail</h2>
          <p className="text-sm text-muted-foreground">Os avisos importantes também podem chegar no seu e-mail. Todos continuam aparecendo aqui.</p>
        </div>
        {providerMissing && (
          <p className="rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-sm text-warning" role="status">
            O envio de e-mails ainda não está ativo nesta instalação. Suas preferências ficam salvas e passam a valer quando ele for ativado.
          </p>
        )}
        <form action={savePreferencesAction} className="grid gap-3">
          <input type="hidden" name="workspaceId" value={workspace.id} />
          <input type="hidden" name="slug" value={slug} />
          <label className="flex items-center gap-2 text-sm font-medium">
            <input type="checkbox" name="email_enabled" defaultChecked={emailOn} /> Receber avisos importantes por e-mail
          </label>
          <fieldset className="grid gap-1.5 sm:grid-cols-2">
            <legend className="mb-1 text-sm text-muted-foreground">Quais avisos</legend>
            {EMAIL_NOTIFICATION_TYPES.map((t) => (
              <label key={t} className="flex items-start gap-2 text-sm">
                <input type="checkbox" name="types" value={t} defaultChecked={!muted.has(t)} className="mt-0.5" /> {TYPE_LABELS[t] ?? t}
              </label>
            ))}
          </fieldset>
          <div>
            <SubmitButton size="sm" pendingText="Salvando…">
              Salvar preferências
            </SubmitButton>
          </div>
        </form>
      </section>
    </div>
  );
}
