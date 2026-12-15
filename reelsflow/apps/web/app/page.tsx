import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { ArrowRight, CalendarClock, ChartColumn, Check, Eye, KeyRound, Layers, ListChecks, Minus, ShieldCheck } from "lucide-react";
import { Logo, LogoMark } from "@/components/logo";
import { ProductDemo } from "@/components/landing/product-demo";
import { LanguageSwitcher } from "@/components/language-switcher";
import { ThemeToggle } from "@/components/theme-toggle";
import { Button } from "@/components/ui/button";
import { OG_LOCALE } from "@/lib/i18n";
import { getT } from "@/lib/i18n/server";

export async function generateMetadata(): Promise<Metadata> {
  const { locale, t } = await getT();
  return {
    title: { absolute: t.meta.homeTitle },
    description: t.meta.homeDescription,
    openGraph: { title: "Zellon AI · Creative Intelligence Platform", description: t.meta.tagline, type: "website", locale: OG_LOCALE[locale] },
  };
}

/** Ícones da proposta de valor e do calendário; os textos vêm do dicionário do idioma (lib/i18n/messages). */
const VALUE_ICONS = [Eye, Layers, ShieldCheck];
const CAL_ICONS = [CalendarClock, ListChecks, KeyRound];

function SectionHead({ eyebrow, title, text, id }: { eyebrow: string; title: string; text?: string; id: string }) {
  return (
    <div className="max-w-2xl">
      <p className="text-eyebrow text-primary-on-tint">{eyebrow}</p>
      <h2 id={id} className="text-headline mt-3">
        {title}
      </h2>
      {text && <p className="mt-4 text-lg text-muted-foreground">{text}</p>}
    </div>
  );
}

function Shot({ src, alt }: { src: string; alt: string }) {
  return (
    <div className="overflow-hidden rounded-xl border bg-card shadow-lg">
      <Image src={src} alt={alt} width={1440} height={900} sizes="(min-width: 1024px) 640px, 100vw" className="h-auto w-full" />
    </div>
  );
}

export default async function HomePage() {
  const { t: m } = await getT();
  const t = m.landing;
  return (
    <div className="flex min-h-dvh flex-col">
      <a href="#conteudo-principal" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-card focus:px-3 focus:py-2 focus:shadow-md">
        {m.common.skipToContent}
      </a>
      <header className="sticky top-0 z-30 border-b bg-background/80 backdrop-blur supports-[backdrop-filter]:bg-background/70">
        <div className="mx-auto flex w-full max-w-6xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <Logo />
          <nav aria-label={t.sections} className="hidden items-center gap-6 text-sm text-muted-foreground lg:flex">
            <a href="#produto" className="hover:text-foreground">{t.navProduct}</a>
            <a href="#estudio" className="hover:text-foreground">{t.navStudio}</a>
            <a href="#integracoes" className="hover:text-foreground">{t.navIntegrations}</a>
            <a href="#planos" className="hover:text-foreground">{t.navPlans}</a>
            <a href="#perguntas" className="hover:text-foreground">{t.navFaq}</a>
          </nav>
          <div className="flex items-center gap-1 sm:gap-2">
            <LanguageSwitcher />
            <ThemeToggle />
            <Button asChild variant="ghost" className="hidden sm:inline-flex">
              <Link href="/login">{m.common.signIn}</Link>
            </Button>
            <Button asChild>
              <Link href="/signup">{m.common.signUp}</Link>
            </Button>
          </div>
        </div>
      </header>

      <main id="conteudo-principal" className="flex-1">
        {/* 1. Hero */}
        <section aria-labelledby="hero-titulo" className="relative overflow-hidden">
          <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-[36rem] bg-[radial-gradient(60%_60%_at_50%_0%,color-mix(in_oklab,var(--primary)_9%,transparent),transparent)]" />
          <div className="relative mx-auto grid w-full max-w-6xl justify-items-center px-4 pb-10 pt-16 text-center sm:px-6 sm:pt-24">
            <p className="animate-rise inline-flex items-center gap-2 rounded-full border bg-card/70 px-3 py-1 text-xs font-medium text-muted-foreground">
              <span className="size-1.5 rounded-full bg-primary" aria-hidden /> Creative Intelligence Platform
            </p>
            <h1 id="hero-titulo" className="text-display animate-rise mt-6 max-w-4xl">
              {t.heroTitleA} <span className="text-muted-foreground">{t.heroTitleB}</span>
            </h1>
            <p className="animate-rise mt-6 max-w-2xl text-lg text-muted-foreground">
              {t.heroText}
            </p>
            <div className="animate-rise mt-9 flex flex-wrap justify-center gap-3">
              <Button asChild size="lg">
                <Link href="/signup">
                  {t.ctaStart} <ArrowRight aria-hidden />
                </Link>
              </Button>
              <Button asChild size="lg" variant="outline">
                <a href="#produto">{t.ctaSeeProduct}</a>
              </Button>
            </div>
            <p className="mt-4 text-sm text-muted-foreground">{t.heroNote}</p>
          </div>
        </section>

        {/* 2. Demonstração real */}
        <section id="produto" aria-labelledby="demo-titulo" className="mx-auto w-full max-w-6xl scroll-mt-20 px-4 pb-20 sm:px-6">
          <h2 id="demo-titulo" className="sr-only">{t.demoTitle}</h2>
          <ProductDemo screens={t.demoScreens} />
          <p className="mt-3 text-center text-xs text-muted-foreground">{t.demoNote}</p>
        </section>

        {/* 3. Proposta de valor */}
        <section aria-labelledby="valor-titulo" className="border-y bg-card/60">
          <div className="mx-auto grid w-full max-w-6xl gap-12 px-4 py-20 sm:px-6 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]">
            <SectionHead id="valor-titulo" eyebrow={t.valueEyebrow} title={t.valueTitle} />
            <ul className="grid gap-8">
              {t.values.map(({ title, text }, i) => {
                const Icon = VALUE_ICONS[i]!;
                return (
                <li key={title} className="grid grid-cols-[2.5rem_minmax(0,1fr)] gap-4">
                  <span className="grid size-10 place-items-center rounded-lg border bg-background text-primary">
                    <Icon className="size-5" aria-hidden />
                  </span>
                  <div>
                    <h3 className="font-medium">{title}</h3>
                    <p className="mt-1 text-muted-foreground">{text}</p>
                  </div>
                </li>
                );
              })}
            </ul>
          </div>
        </section>

        {/* 4. Fluxos principais */}
        <section id="como-funciona" aria-labelledby="fluxo-titulo" className="mx-auto w-full max-w-6xl scroll-mt-20 px-4 py-24 sm:px-6">
          <SectionHead id="fluxo-titulo" eyebrow={t.flowEyebrow} title={t.flowTitle} />
          <ol className="mt-12 grid gap-px overflow-hidden rounded-xl border bg-border sm:grid-cols-2 lg:grid-cols-4">
            {t.flows.map((f, i) => (
              <li key={f.title} className="grid content-start gap-3 bg-card p-6">
                <span className="text-tech text-sm text-primary-on-tint">{String(i + 1).padStart(2, "0")}</span>
                <h3 className="font-medium">{f.title}</h3>
                <p className="text-sm text-muted-foreground">{f.text}</p>
              </li>
            ))}
          </ol>
        </section>

        {/* 5. Studio */}
        <section id="estudio" aria-labelledby="estudio-titulo" className="scroll-mt-20 border-y bg-card/60">
          <div className="mx-auto grid w-full max-w-6xl items-center gap-12 px-4 py-24 sm:px-6 lg:grid-cols-[minmax(0,0.85fr)_minmax(0,1.15fr)]">
            <div>
              <SectionHead id="estudio-titulo" eyebrow={t.studioEyebrow} title={t.studioTitle} text={t.studioText} />
              <ul className="mt-8 grid gap-2.5 text-sm">
                {t.studioHas.map((s) => (
                  <li key={s} className="flex gap-2.5"><Check className="mt-0.5 size-4 shrink-0 text-success" aria-hidden />{s}</li>
                ))}
              </ul>
              <p className="mt-6 text-eyebrow text-muted-foreground">{t.studioNextTitle}</p>
              <ul className="mt-2 grid gap-1.5 text-sm text-muted-foreground">
                {t.studioNext.map((s) => (
                  <li key={s} className="flex gap-2.5"><Minus className="mt-0.5 size-4 shrink-0" aria-hidden />{s}</li>
                ))}
              </ul>
            </div>
            <Shot src="/landing/estudio.webp" alt={t.studioAlt} />
          </div>
        </section>

        {/* 6. Calendário */}
        <section aria-labelledby="cal-titulo" className="mx-auto grid w-full max-w-6xl items-center gap-12 px-4 py-24 sm:px-6 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)]">
          <div className="order-2 lg:order-1">
            <Shot src="/landing/calendario.webp" alt={t.calAlt} />
          </div>
          <div className="order-1 lg:order-2">
            <SectionHead id="cal-titulo" eyebrow={t.calEyebrow} title={t.calTitle} text={t.calText} />
            <ul className="mt-8 grid gap-2.5 text-sm">
              {t.calPoints.map((s, i) => {
                const I = CAL_ICONS[i]!;
                return (
                  <li key={s} className="flex gap-2.5"><I className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />{s}</li>
                );
              })}
            </ul>
          </div>
        </section>

        {/* 7. Inteligência de desempenho */}
        <section aria-labelledby="perf-titulo" className="border-y bg-card/60">
          <div className="mx-auto grid w-full max-w-6xl items-center gap-12 px-4 py-24 sm:px-6 lg:grid-cols-[minmax(0,0.85fr)_minmax(0,1.15fr)]">
            <div>
              <SectionHead id="perf-titulo" eyebrow={t.perfEyebrow} title={t.perfTitle} text={t.perfText} />
              <p className="mt-6 flex items-center gap-2 text-sm text-muted-foreground">
                <ChartColumn className="size-4 text-primary" aria-hidden /> {t.perfNote}
              </p>
            </div>
            <Shot src="/landing/resultados.webp" alt={t.perfAlt} />
          </div>
        </section>

        {/* 8. Integrações */}
        <section id="integracoes" aria-labelledby="int-titulo" className="mx-auto w-full max-w-6xl scroll-mt-20 px-4 py-24 sm:px-6">
          <SectionHead id="int-titulo" eyebrow={t.intEyebrow} title={t.intTitle} text={t.intText} />
          <ul className="mt-12 grid gap-4 sm:grid-cols-2">
            {t.integrations.map((i) => (
              <li key={i.name} className="rounded-xl border bg-card p-6 shadow-xs">
                <div className="flex items-center justify-between gap-3">
                  <h3 className="text-lg font-medium">{i.name}</h3>
                </div>
                <p className="mt-2 text-sm">{i.how}</p>
                <p className="mt-1 text-sm text-muted-foreground">{i.note}</p>
              </li>
            ))}
          </ul>
        </section>

        {/* 9. Planos: sem preços enquanto não houver tabela comercial definida. */}
        <section id="planos" aria-labelledby="planos-titulo" className="mx-auto w-full max-w-6xl scroll-mt-20 px-4 pb-24 sm:px-6">
          <div className="grid gap-8 rounded-2xl border bg-card p-6 shadow-sm sm:p-10 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-center">
            <div className="max-w-2xl">
              <p className="text-eyebrow text-primary-on-tint">{t.plansEyebrow}</p>
              <h2 id="planos-titulo" className="text-headline mt-3">{t.plansTitle}</h2>
              <p className="mt-3 text-muted-foreground">{t.plansText}</p>
            </div>
            <Button asChild size="lg" className="justify-self-start">
              <Link href="/signup">{m.common.signUp}</Link>
            </Button>
          </div>
        </section>

        {/* 10. Perguntas frequentes */}
        <section id="perguntas" aria-labelledby="faq-titulo" className="mx-auto w-full max-w-3xl scroll-mt-20 px-4 pb-24 sm:px-6">
          <p className="text-eyebrow text-primary-on-tint">{t.faqEyebrow}</p>
          <h2 id="faq-titulo" className="text-headline mt-3">{t.faqTitle}</h2>
          <div className="mt-8 divide-y rounded-xl border bg-card shadow-xs">
            {t.faq.map((f) => (
              <details key={f.q} className="group px-5 py-4">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-4 font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
                  {f.q}
                  <span aria-hidden className="text-muted-foreground transition-transform group-open:rotate-45">+</span>
                </summary>
                <p className="mt-2 text-sm text-muted-foreground">{f.a}</p>
              </details>
            ))}
          </div>
        </section>

        {/* 11. CTA final */}
        <section aria-labelledby="cta-titulo" className="px-4 pb-24 sm:px-6">
          <div className="mx-auto grid w-full max-w-6xl justify-items-center gap-6 rounded-2xl border bg-primary-soft px-6 py-16 text-center sm:py-20">
            <LogoMark className="size-10" />
            <h2 id="cta-titulo" className="text-headline max-w-2xl">
              {t.ctaFinal}
            </h2>
            <Button asChild size="lg">
              <Link href="/signup">
                {t.ctaStart} <ArrowRight aria-hidden />
              </Link>
            </Button>
          </div>
        </section>
      </main>

      <footer className="border-t">
        <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center justify-between gap-4 px-4 py-8 text-sm text-muted-foreground sm:px-6">
          <div className="flex items-center gap-3">
            <Logo />
            <span>© {new Date().getFullYear()} Zellon AI</span>
          </div>
          <nav aria-label={m.common.institutional} className="flex gap-4">
            <Link href="/privacy" className="hover:text-foreground hover:underline" hrefLang="pt-BR">
              {m.common.privacy}
            </Link>
            <Link href="/terms" className="hover:text-foreground hover:underline" hrefLang="pt-BR">
              {m.common.terms}
            </Link>
          </nav>
        </div>
      </footer>
    </div>
  );
}
