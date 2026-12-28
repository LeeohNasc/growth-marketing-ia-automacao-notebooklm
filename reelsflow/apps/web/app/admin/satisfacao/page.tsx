import { Star } from "lucide-react";
import { getV3, periodOf3 } from "../data";
import { brt } from "../overview";
import { TriageForm } from "../forms";
import { Bars, Columns, Kpi, LinkFilter, NotYet, PageHead, Panel, Rows, n, pct } from "../ui";
import { CATEGORY_LABEL, PRIORITY_LABEL, STAR_LABEL, TRIAGE_LABEL } from "../v3";

const PERIODS: [string, string][] = [["7", "7 dias"], ["30", "30 dias"], ["90", "90 dias"]];
const when = (iso: string) => new Date(iso).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: "America/Sao_Paulo" });
const KIND: Record<string, string> = { bug: "Problema", ideia: "Ideia", suporte: "Ajuda", outro: "Outro" };

/**
 * Satisfação nativa. Estrelas (1–5) e NPS (0–10) são medidas diferentes e nunca se misturam.
 * Textos dos clientes são exibidos como texto (escapados pelo React), sem nome, e-mail ou workspace.
 */
export default async function AdminSatisfactionPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const days = periodOf3(sp.periodo);
  const one = (x: string | string[] | undefined) => (Array.isArray(x) ? x[0] : x) ?? "";
  const cat = CATEGORY_LABEL[one(sp.categoria)] ? one(sp.categoria) : "";
  const starsN = Number(one(sp.nota));
  const stars = Number.isInteger(starsN) && starsN >= 1 && starsN <= 5 ? starsN : null;
  const v = await getV3(days, cat || null, stars);
  const s = v.satisfaction;
  const keep = { periodo: String(days), categoria: cat || null, nota: stars ? String(stars) : null };
  const weeksWithData = s.weekly.filter((w) => w.n > 0).length;
  const praised = [...s.categories].filter((c) => c.positive > 0).sort((a, b) => b.positive - a.positive).slice(0, 5);
  const complained = [...s.categories].filter((c) => c.negative > 0).sort((a, b) => b.negative - a.negative).slice(0, 5);
  const problems = s.recent.filter((r) => r.problem);
  const wishes = s.recent.filter((r) => r.wish);

  return (
    <>
      <PageHead title="Satisfação e feedbacks" subtitle="Avaliações enviadas pelos clientes no app · amostra sempre indicada" updated={brt(v.generated_at)} />

      <div className="flex flex-wrap gap-2">
        <LinkFilter label="Período" base="/admin/satisfacao" param="periodo" current={String(days)} options={PERIODS} keep={{ ...keep, periodo: null }} />
        <LinkFilter label="Nota" base="/admin/satisfacao" param="nota" current={stars ? String(stars) : ""} options={[["", "Todas as notas"], ...[1, 2, 3, 4, 5].map((x): [string, string] => [String(x), `${x}★`])]} keep={{ ...keep, nota: null }} />
      </div>
      <LinkFilter label="Categoria" base="/admin/satisfacao" param="categoria" current={cat} options={[["", "Todas as categorias"], ...Object.entries(CATEGORY_LABEL)]} keep={{ ...keep, categoria: null }} />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi label="Avaliações" value={n(s.n)} hint={`últimos ${days} dias${cat || stars ? " · com filtro" : ""}`} />
        <Kpi label="Média" value={s.avg === null ? "—" : `${Number(s.avg).toLocaleString("pt-BR", { maximumFractionDigits: 2 })} ★`} hint={`amostra: ${n(s.n)}`} unavailable={s.n === 0} />
        <Kpi label="Satisfeitos (4–5 ★)" value={pct(s.n ? (s.satisfied / s.n) * 100 : null)} hint={`${n(s.satisfied)} de ${n(s.n)}`} unavailable={s.n === 0} />
        <Kpi label="NPS" value={s.nps.score === null ? "—" : n(s.nps.score)} hint={`amostra: ${n(s.nps.n)} resposta(s) · pesquisa separada`} unavailable={s.nps.n === 0} />
      </div>
      {s.n > 0 && s.n < 30 && <p className="text-xs text-muted-foreground">Amostra pequena ({n(s.n)} avaliação(ões)): use os números como sinal, não como tendência.</p>}

      <div className="grid gap-5 lg:grid-cols-2">
        <Panel title="Distribuição das notas" hint={`amostra: ${n(s.n)}`}>
          {s.n ? <Bars items={[5, 4, 3, 2, 1].map((x) => ({ label: `${x}★ ${STAR_LABEL[x - 1]}`, value: s.distribution[String(x) as "1"] }))} /> : <p className="text-sm text-muted-foreground">Nenhuma avaliação no período.</p>}
        </Panel>

        <Panel title="Evolução semanal" hint="Avaliações por semana · 12 semanas">
          {weeksWithData >= 3 ? (
            <Columns label="Avaliações por semana" items={s.weekly.map((w) => ({ key: w.week, label: new Date(`${w.week}T12:00:00Z`).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", timeZone: "UTC" }), value: w.n }))} />
          ) : (
            <p className="text-sm text-muted-foreground">Histórico insuficiente: {n(weeksWithData)} semana(s) com avaliações. O gráfico aparece a partir de 3.</p>
          )}
        </Panel>

        <Panel title="NPS" hint="De 0 a 10, quanto recomendaria a Zellon AI · últimos dias do período">
          <Rows
            rows={[
              ["Promotores (9–10)", `${n(s.nps.promoters)}${s.nps.n ? ` · ${pct((s.nps.promoters / s.nps.n) * 100)}` : ""}`],
              ["Neutros (7–8)", `${n(s.nps.passives)}${s.nps.n ? ` · ${pct((s.nps.passives / s.nps.n) * 100)}` : ""}`],
              ["Detratores (0–6)", `${n(s.nps.detractors)}${s.nps.n ? ` · ${pct((s.nps.detractors / s.nps.n) * 100)}` : ""}`],
              ["NPS (% promotores − % detratores)", s.nps.score === null ? <NotYet key="nps">Sem respostas</NotYet> : n(s.nps.score)],
            ]}
          />
          {s.nps_recent.length > 0 && (
            <ul className="mt-3 grid gap-2 text-sm">
              {s.nps_recent.map((r) => (
                <li key={r.id} className="rounded-lg border p-2.5">
                  <span className="mr-2 font-medium tabular-nums">{r.score}</span>
                  <span className="whitespace-pre-wrap break-words">{r.comment}</span>
                  <span className="ml-2 text-xs text-muted-foreground">{when(r.created_at)}</span>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel title="Categorias" hint="Mais elogiadas (4–5 ★) e mais reclamadas (1–2 ★)">
          {s.categories.length ? (
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <div className="mb-1 text-xs font-medium text-muted-foreground">Mais elogiadas</div>
                <Rows rows={praised.map((c) => [CATEGORY_LABEL[c.category] ?? c.category, `${n(c.positive)} de ${n(c.n)}`])} empty="Nenhum elogio no período." />
              </div>
              <div>
                <div className="mb-1 text-xs font-medium text-muted-foreground">Mais reclamadas</div>
                <Rows rows={complained.map((c) => [CATEGORY_LABEL[c.category] ?? c.category, `${n(c.negative)} de ${n(c.n)}`])} empty="Nenhuma reclamação no período." />
              </div>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">Nenhuma avaliação com categoria no período.</p>
          )}
        </Panel>

        <Panel title="Problemas relatados" hint="Entre as 30 avaliações mais recentes do filtro">
          {problems.length ? (
            <ul className="grid gap-2 text-sm">
              {problems.map((r) => (
                <li key={r.id} className="whitespace-pre-wrap break-words rounded-lg border p-2.5">
                  {r.problem}
                  <span className="mt-1 block text-xs text-muted-foreground">
                    {r.stars}★ · {r.category ? CATEGORY_LABEL[r.category] : "sem categoria"} · {when(r.created_at)}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">Nenhum problema relatado.</p>
          )}
        </Panel>

        <Panel title="Funcionalidades sugeridas" hint="Entre as 30 avaliações mais recentes do filtro">
          {wishes.length ? (
            <ul className="grid gap-2 text-sm">
              {wishes.map((r) => (
                <li key={r.id} className="whitespace-pre-wrap break-words rounded-lg border p-2.5">
                  {r.wish}
                  <span className="mt-1 block text-xs text-muted-foreground">{when(r.created_at)}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">Nenhuma sugestão.</p>
          )}
        </Panel>
      </div>

      <Panel title="Avaliações recentes" hint={`Classifique e priorize · o texto do cliente nunca é alterado · ${Object.entries(s.triage).map(([k, x]) => `${TRIAGE_LABEL[k as keyof typeof TRIAGE_LABEL]}: ${n(x)}`).join(" · ") || "sem itens"}`}>
        {s.recent.length ? (
          <ul className="grid gap-3">
            {s.recent.map((r) => (
              <li key={r.id} className="grid gap-3 rounded-lg border p-3 md:grid-cols-[1fr_20rem]">
                <div className="min-w-0 text-sm">
                  <div className="mb-1 flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center gap-0.5 font-medium" aria-label={`${r.stars} de 5 estrelas`}>
                      {r.stars} <Star className="size-3.5 fill-warning text-warning" aria-hidden /> {STAR_LABEL[r.stars - 1]}
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {r.category ? CATEGORY_LABEL[r.category] : "sem categoria"} · {r.source === "prompt" ? "convite" : "espontânea"} · {when(r.created_at)}
                    </span>
                  </div>
                  <dl className="grid gap-1">
                    {(
                      [
                        ["Gostou", r.liked],
                        ["Melhorar", r.improve],
                        ["Problema", r.problem],
                        ["Sugestão", r.wish],
                      ] as const
                    )
                      .filter(([, t]) => t)
                      .map(([k, t]) => (
                        <div key={k}>
                          <dt className="inline text-xs text-muted-foreground">{k}: </dt>
                          <dd className="inline whitespace-pre-wrap break-words">{t}</dd>
                        </div>
                      ))}
                  </dl>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Situação: {TRIAGE_LABEL[r.status]} · prioridade {PRIORITY_LABEL[r.priority].toLowerCase()}
                    {r.note ? ` · nota: ${r.note}` : ""}
                  </p>
                </div>
                <TriageForm source="rating" id={r.id} status={r.status} priority={r.priority} />
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">Nenhuma avaliação no filtro.</p>
        )}
      </Panel>

      <Panel title="Feedback e suporte" hint={`Mensagens enviadas pelo menu "Feedback e suporte" · últimos ${days} dias`}>
        {s.support.length ? (
          <ul className="grid gap-3">
            {s.support.map((r) => (
              <li key={r.id} className="grid gap-3 rounded-lg border p-3 md:grid-cols-[1fr_20rem]">
                <div className="min-w-0 text-sm">
                  <div className="mb-1 text-xs text-muted-foreground">
                    {KIND[r.kind] ?? r.kind} · {when(r.created_at)} · {TRIAGE_LABEL[r.status]}
                  </div>
                  <p className="whitespace-pre-wrap break-words">{r.message}</p>
                </div>
                <TriageForm source="support" id={r.id} status={r.status} priority={r.priority} />
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">Nenhuma mensagem no período.</p>
        )}
      </Panel>
    </>
  );
}
