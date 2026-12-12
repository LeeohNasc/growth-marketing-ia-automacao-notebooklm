"use client";
import Link from "next/link";
import { useRef, useState, useTransition } from "react";
import { AlertTriangle, Check, Film, ImageIcon, Loader2, Sparkles } from "lucide-react";
import { BATCH_PERIODS, type BatchSpread } from "@reelsflow/domain";
import { NetworkIcon } from "@/components/network-icon";
import { ComposerSection } from "@/components/composer/composer-ui";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { TIMEZONES } from "@/lib/timezones";
import { cn } from "@/lib/utils";
import { previewBatchAction, saveBatchAction, type BatchError, type BatchInput, type BatchPreview, type BatchSaved } from "./actions";

export type BatchMedia = { id: string; name: string; kind: "video" | "image"; createdAt: string; thumbUrl: string | null };
export type BatchAccount = { id: string; name: string; platform: string; paused: boolean };

const WEEKDAYS = [
  [1, "Seg"],
  [2, "Ter"],
  [3, "Qua"],
  [4, "Qui"],
  [5, "Sex"],
  [6, "Sáb"],
  [7, "Dom"],
] as const;

const fmtDate = (d: string) => {
  const [y, m, day] = d.split("-").map(Number);
  return new Date(Date.UTC(y!, m! - 1, day!)).toLocaleDateString("pt-BR", { weekday: "short", day: "2-digit", month: "short", timeZone: "UTC" });
};

export function BatchPlanner({ slug, timezone, today, media, accounts, truncated }: { slug: string; timezone: string; today: string; media: BatchMedia[]; accounts: BatchAccount[]; truncated: boolean }) {
  const [selected, setSelected] = useState<string[]>([]);
  const [kind, setKind] = useState<"all" | "video" | "image">("all");
  const [order, setOrder] = useState<BatchInput["order"]>("manual");
  const [accountIds, setAccountIds] = useState<string[]>(() => (accounts.length === 1 ? [accounts[0]!.id] : []));
  const [startDate, setStartDate] = useState(today);
  const [days, setDays] = useState<number>(30);
  const [weekdays, setWeekdays] = useState<number[]>([1, 2, 3, 4, 5, 6, 7]);
  const [times, setTimes] = useState("09:00");
  const [tz, setTz] = useState(timezone);
  const [spread, setSpread] = useState<BatchSpread>("even");
  const [name, setName] = useState("");
  const [preview, setPreview] = useState<BatchPreview | null>(null);
  const [error, setError] = useState<BatchError | null>(null);
  const [saved, setSaved] = useState<BatchSaved | null>(null);
  const [pending, start] = useTransition();
  // Uma chave por conjunto de dados: clicar de novo (ou repetir após erro de rede) não cria outro lote.
  const requestIds = useRef(new Map<string, string>());

  const visible = media.filter((m) => kind === "all" || m.kind === kind);
  const accName = new Map(accounts.map((a) => [a.id, a.name]));

  const input = (): BatchInput => {
    const base = { slug, name, mediaIds: selected, order, accountIds, startDate, days, weekdays, times: times.split(/[\s,;]+/).filter(Boolean), timezone: tz, spread };
    const sig = JSON.stringify({ ...base, name: undefined });
    // Também guardada na aba (sessionStorage): recarregar a página depois de um erro de rede e salvar de novo
    // devolve o mesmo lote em vez de criar outro. Outra aba gera chave nova (permite refazer um lote arquivado).
    const store = `zellon:batch-key:${sig}`;
    let id = requestIds.current.get(sig);
    if (!id) {
      try {
        id = sessionStorage.getItem(store) ?? undefined;
      } catch {}
      id ??= crypto.randomUUID();
      requestIds.current.set(sig, id);
      try {
        sessionStorage.setItem(store, id);
      } catch {}
    }
    return { ...base, requestId: id };
  };
  const changed = () => {
    setPreview(null);
    setSaved(null);
    setError(null);
  };
  const toggle = (id: string) => {
    changed();
    setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
  };
  const runPreview = () =>
    start(async () => {
      setSaved(null);
      const r = await previewBatchAction(input());
      if (r.ok) {
        setPreview(r);
        setError(null);
      } else {
        setPreview(null);
        setError(r);
      }
    });
  const runSave = () =>
    start(async () => {
      const r = await saveBatchAction(input());
      if (r.ok) {
        setSaved(r);
        setError(null);
      } else setError(r);
    });

  const byDate = new Map<string, BatchPreview["items"]>();
  for (const it of preview?.items ?? []) byDate.set(it.localDate, [...(byDate.get(it.localDate) ?? []), it]);
  const conflicts = (preview?.items ?? []).filter((i) => i.conflicts.length).length;

  return (
    <div className="grid gap-5">
      {/* Conteúdos + opções num bloco próprio: o painel fixo (sticky) fica preso a este bloco e não desliza sobre a
          Distribuição — antes cobria o botão "Salvar como planejado" em 1366×900. */}
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_24rem]">
      <ComposerSection n={1} id="bp-media" title="Conteúdos" done={selected.length > 0} hint={`${selected.length} de ${media.length} selecionados · a ordem do número é a da distribuição`} className="content-start">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex flex-wrap gap-1">
            {(["all", "video", "image"] as const).map((k) => (
              <Button key={k} size="sm" variant={kind === k ? "default" : "outline"} onClick={() => setKind(k)} aria-pressed={kind === k}>
                {k === "all" ? "Todos" : k === "video" ? "Vídeos" : "Imagens"}
              </Button>
            ))}
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                changed();
                setSelected((s) => [...s, ...visible.map((m) => m.id).filter((id) => !s.includes(id))].slice(0, 200));
              }}
            >
              Selecionar todos
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={!selected.length}
              onClick={() => {
                changed();
                setSelected([]);
              }}
            >
              Limpar
            </Button>
          </div>
        </div>
        {truncated && <p className="text-xs text-muted-foreground">Mostrando os 500 mais recentes.</p>}
        <ul className="grid max-h-[40rem] auto-rows-max grid-cols-3 content-start gap-2 overflow-y-auto p-0.5 sm:grid-cols-[repeat(auto-fill,minmax(6.5rem,1fr))]" aria-label="Biblioteca">
          {visible.map((m) => {
            const pos = selected.indexOf(m.id);
            return (
              <li key={m.id}>
                <button
                  type="button"
                  onClick={() => toggle(m.id)}
                  aria-pressed={pos >= 0}
                  aria-label={`${m.name}${pos >= 0 ? `, posição ${pos + 1}` : ""}`}
                  className={cn(
                    "relative block aspect-[4/5] w-full overflow-hidden rounded-xl border-2 bg-muted text-left outline-none transition-shadow focus-visible:ring-2 focus-visible:ring-ring",
                    pos >= 0 ? "border-primary shadow-[0_0_0_3px_var(--primary-soft)]" : "border-transparent hover:border-border-strong",
                  )}
                >
                  {m.thumbUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={m.thumbUrl} alt="" loading="lazy" className="h-full w-full object-cover" />
                  ) : (
                    <span className="grid h-full place-items-center text-muted-foreground">{m.kind === "image" ? <ImageIcon className="size-6" /> : <Film className="size-6" />}</span>
                  )}
                  <span className="absolute left-1.5 top-1.5 rounded-md bg-black/55 px-1.5 text-[0.625rem] leading-4 text-white">{m.kind === "image" ? "Imagem" : "Vídeo"}</span>
                  {pos >= 0 && <span className="absolute right-1.5 top-1.5 grid size-6 place-items-center rounded-full bg-primary text-xs font-semibold text-primary-foreground">{pos + 1}</span>}
                  <span className="absolute inset-x-0 bottom-0 truncate bg-gradient-to-t from-black/65 to-transparent px-1.5 pb-1 pt-3 text-[0.6875rem] text-white">{m.name}</span>
                </button>
              </li>
            );
          })}
        </ul>
        {visible.length === 0 && <p className="text-sm text-muted-foreground">Nenhum item desse tipo pronto na Biblioteca.</p>}
      </ComposerSection>

      <aside className="grid content-start gap-4 lg:sticky lg:top-[4.75rem]">
        <ComposerSection n={2} id="bp-plan" title="Perfis e período" done={accountIds.length > 0 && weekdays.length > 0 && Boolean(times.trim())}>
          <fieldset className="grid gap-1.5">
            <legend className="mb-1 text-sm font-medium">Perfis</legend>
            {accounts.map((a) => (
              <label key={a.id} className="flex min-h-10 cursor-pointer items-center gap-2.5 rounded-lg border px-2.5 py-1.5 text-sm transition-colors hover:bg-accent has-[:checked]:border-primary has-[:checked]:bg-primary-soft/50">
                <input
                  className="accent-[var(--primary)]"
                  type="checkbox"
                  checked={accountIds.includes(a.id)}
                  onChange={(e) => {
                    changed();
                    setAccountIds((s) => (e.target.checked ? [...s, a.id] : s.filter((x) => x !== a.id)));
                  }}
                />
                <NetworkIcon platform={a.platform} className="size-4" decorative />
                <span className="truncate">{a.name}</span>
                {a.paused && <Badge variant="outline">pausado</Badge>}
              </label>
            ))}
          </fieldset>
          <div className="grid grid-cols-2 gap-2">
            <div className="grid gap-1">
              <Label htmlFor="bp-start">Início</Label>
              <Input
                id="bp-start"
                type="date"
                min={today}
                value={startDate}
                onChange={(e) => {
                  changed();
                  setStartDate(e.target.value);
                }}
              />
            </div>
            <div className="grid gap-1">
              <Label htmlFor="bp-tz">Fuso</Label>
              <select
                id="bp-tz"
                className="h-9 rounded-md border bg-background px-2 text-sm"
                value={tz}
                onChange={(e) => {
                  changed();
                  setTz(e.target.value);
                }}
              >
                {[...new Set([timezone, ...TIMEZONES])].map((id) => (
                  <option key={id} value={id}>
                    {id.replace(/_/g, " ")}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="grid gap-1">
            <span className="text-sm font-medium">Período</span>
            <div className="flex flex-wrap gap-1" role="group" aria-label="Período">
              {BATCH_PERIODS.map((d) => (
                <Button
                  key={d}
                  size="sm"
                  variant={days === d ? "default" : "outline"}
                  aria-pressed={days === d}
                  onClick={() => {
                    changed();
                    setDays(d);
                  }}
                >
                  {d} dias
                </Button>
              ))}
            </div>
          </div>
          <div className="grid gap-1">
            <span className="text-sm font-medium">Dias da semana</span>
            <div className="flex flex-wrap gap-1" role="group" aria-label="Dias da semana">
              {WEEKDAYS.map(([n, l]) => (
                <Button
                  key={n}
                  size="sm"
                  variant={weekdays.includes(n) ? "default" : "outline"}
                  aria-pressed={weekdays.includes(n)}
                  onClick={() => {
                    changed();
                    setWeekdays((s) => (s.includes(n) ? s.filter((x) => x !== n) : [...s, n]));
                  }}
                >
                  {l}
                </Button>
              ))}
            </div>
          </div>
          <div className="grid gap-1">
            <Label htmlFor="bp-times">Horários (separe por vírgula)</Label>
            <Input
              id="bp-times"
              value={times}
              placeholder="09:00, 18:30"
              onChange={(e) => {
                changed();
                setTimes(e.target.value);
              }}
            />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div className="grid gap-1">
              <Label htmlFor="bp-order">Ordem</Label>
              <select
                id="bp-order"
                className="h-9 rounded-md border bg-background px-2 text-sm"
                value={order}
                onChange={(e) => {
                  changed();
                  setOrder(e.target.value as BatchInput["order"]);
                }}
              >
                <option value="manual">Ordem da seleção</option>
                <option value="newest">Mais recentes primeiro</option>
                <option value="oldest">Mais antigos primeiro</option>
              </select>
            </div>
            <div className="grid gap-1">
              <Label htmlFor="bp-spread">Distribuição</Label>
              <select
                id="bp-spread"
                className="h-9 rounded-md border bg-background px-2 text-sm"
                value={spread}
                onChange={(e) => {
                  changed();
                  setSpread(e.target.value as BatchSpread);
                }}
              >
                <option value="even">Espalhar no período</option>
                <option value="sequential">Um após o outro</option>
              </select>
            </div>
          </div>
          <div className="grid gap-1">
            <Label htmlFor="bp-name">Nome do lote (opcional)</Label>
            <Input id="bp-name" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} />
          </div>
          <Button onClick={runPreview} disabled={pending || !selected.length || !accountIds.length}>
            {pending && !preview ? <Loader2 className="size-4 animate-spin" /> : <Sparkles className="size-4" />} Ver distribuição
          </Button>
          {error && (
            <Alert variant="destructive" role="alert">
              {error.message}
            </Alert>
          )}
        </ComposerSection>
      </aside>
      </div>

      {preview && (
        <ComposerSection n={3} id="bp-preview" title="Distribuição" done={Boolean(saved)}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-sm text-muted-foreground">
                {preview.items.length} conteúdos · {preview.publications} publicações · {byDate.size} {byDate.size === 1 ? "dia" : "dias"} · até {fmtDate(preview.endDate)} · {preview.capacity} horários livres no período
              </p>
            </div>
            {saved ? (
              <div className="flex flex-wrap items-center gap-2">
                <span className="flex items-center gap-1 text-sm text-success">
                  <Check className="size-4" /> {saved.resumed ? "Este lote já estava salvo — nada foi duplicado." : `Lote salvo como planejado (${saved.publications} publicações).`}
                </span>
                <Button asChild size="sm">
                  <Link href={`/w/${slug}/calendar?campaign=${saved.campaignId}&date=${saved.firstDate}`}>Abrir no calendário</Link>
                </Button>
              </div>
            ) : (
              <Button onClick={runSave} disabled={pending}>
                {pending ? <Loader2 className="size-4 animate-spin" /> : null} Salvar como planejado
              </Button>
            )}
          </div>
          <p className="text-xs text-muted-foreground">Nada será publicado ao salvar. Um administrador aprova o lote e então ele pode ser agendado.</p>
          {conflicts > 0 && (
            <Alert>
              <AlertTriangle className="mr-1 inline size-4" /> {conflicts} conteúdo(s) ficam perto de algo já planejado ou agendado no mesmo perfil. Você pode salvar e ajustar no calendário.
            </Alert>
          )}
          {preview.skipped.length > 0 && (
            <Alert>
              {preview.skipped.length} publicação(ões) ficaram de fora:{" "}
              {preview.skipped
                .slice(0, 5)
                .map((s) => `${s.name} → ${accName.get(s.accountId) ?? "perfil"} (${s.reason === "incompatible" ? "formato não aceito pela rede" : "sem horário livre"})`)
                .join("; ")}
              {preview.skipped.length > 5 ? "…" : ""}
            </Alert>
          )}
          <ol className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
            {[...byDate.entries()].map(([d, items]) => (
              <li key={d} className="rounded-xl border bg-background p-2.5">
                <p className="mb-1 text-xs font-semibold uppercase text-muted-foreground">{fmtDate(d)}</p>
                <ul className="grid gap-1">
                  {items.map((it) => {
                    const m = media.find((x) => x.id === it.mediaId);
                    return (
                      <li key={it.mediaId} className="flex items-center gap-2 text-sm">
                        {m?.thumbUrl ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={m.thumbUrl} alt="" className="size-9 shrink-0 rounded object-cover" />
                        ) : (
                          <span className="grid size-9 shrink-0 place-items-center rounded bg-muted">{m?.kind === "image" ? <ImageIcon className="size-4" /> : <Film className="size-4" />}</span>
                        )}
                        <span className="min-w-0 flex-1">
                          <span className="block truncate">{it.name}</span>
                          <span className="text-xs text-muted-foreground">
                            {it.localTime.slice(0, 5)}
                            {it.dstAdjusted ? " (ajustado pelo horário de verão)" : ""} · {it.accountIds.map((a) => accName.get(a)).join(", ")}
                          </span>
                        </span>
                        {it.conflicts.length > 0 && <AlertTriangle className="size-4 shrink-0 text-warning" aria-label="Perto de outra publicação" />}
                      </li>
                    );
                  })}
                </ul>
              </li>
            ))}
          </ol>
        </ComposerSection>
      )}
    </div>
  );
}
