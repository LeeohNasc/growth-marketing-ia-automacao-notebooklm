import type { Metadata } from "next";
import { SOCIAL_PLATFORM_LABELS, suggestPostingTimes, type PostingStat, type SocialPlatform } from "@reelsflow/domain";
import { PageHeader } from "@/components/page-header";
import { requireWorkspace } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Melhores horários" };

const WEEKDAYS = ["", "Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado", "Domingo"];

/**
 * Sugestão de horários calculada por CÓDIGO (sem IA e sem custo) a partir dos resultados reais sincronizados do
 * workspace nos últimos 180 dias. Sem amostra suficiente, a tela diz isso em vez de inventar horário "ideal".
 */
export default async function AiTimesPage({ params }: { params: Promise<{ workspace: string }> }) {
  const { workspace: slug } = await params;
  const { workspace } = await requireWorkspace(slug);
  const supabase = await createClient();
  const tz = workspace.default_timezone;
  const { data } = await supabase.rpc("ai_posting_stats", { p_workspace: workspace.id, p_timezone: tz });
  const stats = (data ?? []) as PostingStat[];
  const platforms = [...new Set(stats.map((s) => s.platform))];
  const overall = suggestPostingTimes(stats);

  return (
    <div className="grid gap-5">
      <PageHeader title="Melhores horários" description={`Com base nos resultados reais das suas publicações (últimos 180 dias, fuso ${tz}). Sem custo de IA.`} />
      <section className="grid gap-3 rounded-2xl border bg-card p-4 shadow-card sm:p-5" data-testid="ai-times">
        <h2 className="font-semibold">Todas as redes</h2>
        <Suggestion s={overall} />
      </section>
      {platforms.map((p) => (
        <section key={p} className="grid gap-3 rounded-2xl border bg-card p-4 shadow-card sm:p-5">
          <h2 className="font-semibold">{SOCIAL_PLATFORM_LABELS[p as SocialPlatform] ?? p}</h2>
          <Suggestion s={suggestPostingTimes(stats, { platform: p, minTotal: 8 })} />
        </section>
      ))}
      <p className="text-xs text-muted-foreground">
        A taxa de engajamento é a informada pela rede (via Zernio). Horários com poucas publicações não entram. Isto mostra o que funcionou no
        passado; não é garantia de resultado futuro.
      </p>
    </div>
  );
}

function Suggestion({ s }: { s: ReturnType<typeof suggestPostingTimes> }) {
  if (!s.enough)
    return (
      <p className="text-sm text-muted-foreground">
        Dados insuficientes: {s.sample} publicação(ões) com métricas; são necessárias pelo menos {s.needed}. Publique e sincronize mais conteúdos para
        ver uma sugestão confiável.
      </p>
    );
  return (
    <ol className="grid gap-2 sm:grid-cols-3">
      {s.slots.map((x, i) => (
        <li key={`${x.weekday}-${x.hour}`} className="rounded-xl border bg-background p-3">
          <p className="text-xs text-muted-foreground">{i + 1}º</p>
          <p className="font-semibold">
            {WEEKDAYS[x.weekday]}, {String(x.hour).padStart(2, "0")}h
          </p>
          <p className="text-xs text-muted-foreground">
            {x.avgEngagementRate}% de engajamento médio · {x.posts} publicações
          </p>
        </li>
      ))}
      <li className="text-xs text-muted-foreground sm:col-span-3">Amostra: {s.sample} publicações.</li>
    </ol>
  );
}
