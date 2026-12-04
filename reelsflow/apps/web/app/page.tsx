import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { ArrowRight, CalendarClock, ChartColumn, Check, Eye, KeyRound, Layers, ListChecks, Minus, ShieldCheck } from "lucide-react";
import { Logo, LogoMark } from "@/components/logo";
import { ProductDemo } from "@/components/landing/product-demo";
import { ThemeToggle } from "@/components/theme-toggle";
import { Button } from "@/components/ui/button";

export const metadata: Metadata = {
  title: { absolute: "CriaFlow · Da ideia à publicação. Tudo sob seu controle." },
  description:
    "Plataforma criativa para planejar, editar, agendar e acompanhar vídeos curtos em Instagram, Facebook, TikTok e YouTube. Conexão por login oficial, sem pedir a senha das suas redes.",
  openGraph: { title: "CriaFlow · Creative Intelligence Platform", description: "Da ideia à publicação. Tudo sob seu controle.", type: "website", locale: "pt_BR" },
};

/** Proposta de valor: três compromissos verificáveis no produto. */
const VALUES = [
  { icon: Eye, title: "Você vê antes de sair", text: "Prévia aproximada por rede, com avatar, @ e corte vertical, ao lado do formulário. Nada é publicado antes do horário que você definiu." },
  { icon: Layers, title: "Um fluxo, várias redes", text: "Biblioteca, compositor, calendário, fila e resultados no mesmo lugar, com a situação real de cada publicação." },
  { icon: ShieldCheck, title: "Controle e transparência", text: "Login oficial de cada plataforma, fila pausável a qualquer momento e métricas que nunca são estimadas." },
];

const FLOWS = [
  { title: "Conectar", text: "Autorize cada rede pelo login oficial. Você revoga o acesso quando quiser." },
  { title: "Criar", text: "Envie vídeos para a Biblioteca, escreva a legenda e veja a prévia por rede." },
  { title: "Agendar", text: "Defina dia e hora, ou crie uma campanha com dias e horários fixos." },
  { title: "Acompanhar", text: "Fila com a situação de cada publicação e resultados sincronizados das redes." },
];

const STUDIO_HAS = ["Dois vídeos em um Reel vertical 9:16", "Divisão 50/50, 60/40 ou 40/60", "Zoom e enquadramento por vídeo", "Trechos de início e fim e escolha do áudio", "Exportação para a Biblioteca, pronta para agendar"];
const STUDIO_NEXT = ["Legendas automáticas", "Linha do tempo com várias faixas", "Edição em lote"];

/** Situação real de cada integração. Não é uma lista de parceiros. */
const INTEGRATIONS = [
  { name: "Instagram", how: "Login oficial do Instagram (contas profissionais)", note: "Requer aprovação do app pela Meta para uso aberto." },
  { name: "Facebook", how: "Login do Facebook, para Páginas", note: "Disponível quando configurado no ambiente." },
  { name: "TikTok", how: "Por meio do parceiro de integração (Zernio)", note: "Sem conexão direta; disponibilidade depende do plano contratado com o parceiro." },
  { name: "YouTube", how: "Por meio do parceiro de integração (Zernio)", note: "Sem conexão direta; disponibilidade depende do plano contratado com o parceiro." },
];

const FAQ = [
  {
    q: "O CriaFlow pede a senha das minhas redes sociais?",
    a: "Não. A conexão é feita pelo login oficial de cada plataforma (OAuth). O CriaFlow recebe só a autorização para publicar e ler métricas, e você pode revogá-la a qualquer momento.",
  },
  {
    q: "Quais redes são suportadas?",
    a: "Instagram, Facebook, TikTok e YouTube, conforme a disponibilidade de cada integração. Algumas dependem de aprovação das próprias plataformas; a página de contas mostra o que está disponível para o seu workspace.",
  },
  {
    q: "Algo é publicado sem eu pedir?",
    a: "Não. Só é publicado o que você agendou ou o que uma campanha sua programou, no horário definido. Você pode pausar a fila ou uma conta a qualquer momento.",
  },
  {
    q: "As métricas são reais?",
    a: "Sim. Os números vêm das redes conectadas. Quando uma métrica não está disponível, o CriaFlow mostra que ela está indisponível em vez de estimar.",
  },
  {
    q: "Posso exportar ou apagar meus dados?",
    a: "Sim. Em Minha conta você baixa um arquivo com seus dados e pode excluir a conta.",
  },
];

function SectionHead({ eyebrow, title, text, id }: { eyebrow: string; title: string; text?: string; id: string }) {
  return (
    <div className="max-w-2xl">
      <p className="text-eyebrow text-brand">{eyebrow}</p>
      <h2 id={id} className="text-editorial mt-3 text-4xl sm:text-5xl">
        {title}
      </h2>
      {text && <p className="mt-4 text-lg text-muted-foreground">{text}</p>}
    </div>
  );
}

function Shot({ src, alt }: { src: string; alt: string }) {
  return (
    <div className="overflow-hidden rounded-xl border border-border-strong bg-[#0b0e14] shadow-lg">
      <Image src={src} alt={alt} width={1440} height={900} sizes="(min-width: 1024px) 640px, 100vw" className="h-auto w-full" />
    </div>
  );
}

export default function HomePage() {
  return (
    <div className="flex min-h-dvh flex-col">
      <a href="#conteudo-principal" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-card focus:px-3 focus:py-2 focus:shadow-md">
        Pular para o conteúdo
      </a>
      <header className="sticky top-0 z-30 border-b bg-background/80 backdrop-blur supports-[backdrop-filter]:bg-background/70">
        <div className="mx-auto flex w-full max-w-6xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <Logo />
          <nav aria-label="Seções" className="hidden items-center gap-6 text-sm text-muted-foreground lg:flex">
            <a href="#produto" className="hover:text-foreground">Produto</a>
            <a href="#estudio" className="hover:text-foreground">Estúdio</a>
            <a href="#integracoes" className="hover:text-foreground">Integrações</a>
            <a href="#planos" className="hover:text-foreground">Planos</a>
            <a href="#perguntas" className="hover:text-foreground">Perguntas</a>
          </nav>
          <div className="flex items-center gap-1 sm:gap-2">
            <ThemeToggle />
            <Button asChild variant="ghost" className="hidden sm:inline-flex">
              <Link href="/login">Entrar</Link>
            </Button>
            <Button asChild>
              <Link href="/signup">Criar conta</Link>
            </Button>
          </div>
        </div>
      </header>

      <main id="conteudo-principal" className="flex-1">
        {/* 1. Hero */}
        <section aria-labelledby="hero-titulo" className="relative overflow-hidden">
          <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-[36rem] bg-[radial-gradient(60%_60%_at_50%_0%,color-mix(in_oklab,var(--primary)_16%,transparent),transparent)]" />
          <div className="relative mx-auto grid w-full max-w-6xl justify-items-center px-4 pb-10 pt-16 text-center sm:px-6 sm:pt-24">
            <p className="animate-rise inline-flex items-center gap-2 rounded-full border bg-card/70 px-3 py-1 text-xs font-medium text-muted-foreground">
              <span className="size-1.5 rounded-full bg-brand-soft" aria-hidden /> Creative Intelligence Platform
            </p>
            <h1 id="hero-titulo" className="text-editorial animate-rise mt-6 max-w-4xl text-[2.75rem] sm:text-7xl lg:text-[5.25rem]">
              Da ideia à publicação. <em className="text-brand">Tudo sob seu controle.</em>
            </h1>
            <p className="animate-rise mt-6 max-w-2xl text-lg text-muted-foreground">
              Organize vídeos curtos, escreva e confira a prévia de cada rede, agende com precisão e acompanhe o que foi publicado. Em uma só plataforma.
            </p>
            <div className="animate-rise mt-9 flex flex-wrap justify-center gap-3">
              <Button asChild size="lg">
                <Link href="/signup">
                  Começar agora <ArrowRight aria-hidden />
                </Link>
              </Button>
              <Button asChild size="lg" variant="outline">
                <a href="#produto">Ver o produto</a>
              </Button>
            </div>
            <p className="mt-4 text-sm text-muted-foreground">Sem cartão de crédito. Em desenvolvimento ativo: algumas integrações dependem de aprovação das plataformas.</p>
          </div>
        </section>

        {/* 2. Demonstração real */}
        <section id="produto" aria-labelledby="demo-titulo" className="mx-auto w-full max-w-6xl scroll-mt-20 px-4 pb-20 sm:px-6">
          <h2 id="demo-titulo" className="sr-only">Demonstração do produto</h2>
          <ProductDemo />
          <p className="mt-3 text-center text-xs text-muted-foreground">Capturas da interface real em um workspace de exemplo. Nomes, vídeos e números são fictícios.</p>
        </section>

        {/* 3. Proposta de valor */}
        <section aria-labelledby="valor-titulo" className="border-y bg-card/60">
          <div className="mx-auto grid w-full max-w-6xl gap-12 px-4 py-20 sm:px-6 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]">
            <SectionHead id="valor-titulo" eyebrow="Por que CriaFlow" title="Menos abas abertas. Mais controle sobre o que sai." />
            <ul className="grid gap-8">
              {VALUES.map(({ icon: Icon, title, text }) => (
                <li key={title} className="grid grid-cols-[2.5rem_minmax(0,1fr)] gap-4">
                  <span className="grid size-10 place-items-center rounded-lg border bg-background text-primary">
                    <Icon className="size-5" aria-hidden />
                  </span>
                  <div>
                    <h3 className="font-medium">{title}</h3>
                    <p className="mt-1 text-muted-foreground">{text}</p>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        </section>

        {/* 4. Fluxos principais */}
        <section id="como-funciona" aria-labelledby="fluxo-titulo" className="mx-auto w-full max-w-6xl scroll-mt-20 px-4 py-24 sm:px-6">
          <SectionHead id="fluxo-titulo" eyebrow="Como funciona" title="Quatro movimentos, do arquivo à rede." />
          <ol className="mt-12 grid gap-px overflow-hidden rounded-xl border bg-border sm:grid-cols-2 lg:grid-cols-4">
            {FLOWS.map((f, i) => (
              <li key={f.title} className="grid content-start gap-3 bg-card p-6">
                <span className="text-editorial text-4xl text-brand">{String(i + 1).padStart(2, "0")}</span>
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
              <SectionHead id="estudio-titulo" eyebrow="CriaFlow Studio" title="Edite no formato em que vai publicar." text="A prévia usa as mesmas regras de enquadramento e tempo do arquivo final. Os vídeos de origem nunca são alterados." />
              <ul className="mt-8 grid gap-2.5 text-sm">
                {STUDIO_HAS.map((t) => (
                  <li key={t} className="flex gap-2.5"><Check className="mt-0.5 size-4 shrink-0 text-success" aria-hidden />{t}</li>
                ))}
              </ul>
              <p className="mt-6 text-eyebrow text-muted-foreground">Ainda não disponível</p>
              <ul className="mt-2 grid gap-1.5 text-sm text-muted-foreground">
                {STUDIO_NEXT.map((t) => (
                  <li key={t} className="flex gap-2.5"><Minus className="mt-0.5 size-4 shrink-0" aria-hidden />{t}</li>
                ))}
              </ul>
            </div>
            <Shot src="/landing/estudio.webp" alt="Editor de tela dividida com prévia vertical à esquerda e controles de vídeos, divisão e enquadramento à direita." />
          </div>
        </section>

        {/* 6. Calendário */}
        <section aria-labelledby="cal-titulo" className="mx-auto grid w-full max-w-6xl items-center gap-12 px-4 py-24 sm:px-6 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)]">
          <div className="order-2 lg:order-1">
            <Shot src="/landing/calendario.webp" alt="Calendário editorial do mês com publicações agendadas, publicadas e com problema." />
          </div>
          <div className="order-1 lg:order-2">
            <SectionHead id="cal-titulo" eyebrow="Calendário editorial" title="A semana inteira, à vista." text="Mês, semana, dia e lista. Filtre por situação, campanha e conta, e reagende com aviso de conflito de horário." />
            <ul className="mt-8 grid gap-2.5 text-sm">
              {[
                [CalendarClock, "Horários no fuso do workspace"],
                [ListChecks, "Situação real: agendada, em andamento, publicada ou com problema"],
                [KeyRound, "Contas pausadas ou sem autorização ficam evidentes"],
              ].map(([Icon, t]) => {
                const I = Icon as typeof CalendarClock;
                return (
                  <li key={t as string} className="flex gap-2.5"><I className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />{t as string}</li>
                );
              })}
            </ul>
          </div>
        </section>

        {/* 7. Inteligência de desempenho */}
        <section aria-labelledby="perf-titulo" className="border-y bg-card/60">
          <div className="mx-auto grid w-full max-w-6xl items-center gap-12 px-4 py-24 sm:px-6 lg:grid-cols-[minmax(0,0.85fr)_minmax(0,1.15fr)]">
            <div>
              <SectionHead id="perf-titulo" eyebrow="Inteligência de desempenho" title="Números das redes. Nada estimado." text="Visualizações, curtidas, comentários e compartilhamentos sincronizados das contas conectadas, com ranking e análise por vídeo. Quando uma métrica não existe, a tela diz que está indisponível." />
              <p className="mt-6 flex items-center gap-2 text-sm text-muted-foreground">
                <ChartColumn className="size-4 text-primary" aria-hidden /> Métricas dependem da permissão de leitura de cada rede.
              </p>
            </div>
            <Shot src="/landing/resultados.webp" alt="Tela de resultados com métricas por período e ranking de vídeos." />
          </div>
        </section>

        {/* 8. Integrações */}
        <section id="integracoes" aria-labelledby="int-titulo" className="mx-auto w-full max-w-6xl scroll-mt-20 px-4 py-24 sm:px-6">
          <SectionHead id="int-titulo" eyebrow="Integrações" title="Conexão oficial. Sem senhas." text="Estas são as integrações e a situação atual de cada uma. A página de contas do seu workspace mostra o que está habilitado para você." />
          <ul className="mt-12 grid gap-4 sm:grid-cols-2">
            {INTEGRATIONS.map((i) => (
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
              <p className="text-eyebrow text-brand">Planos</p>
              <h2 id="planos-titulo" className="text-editorial mt-3 text-4xl">Comece pelo plano inicial</h2>
              <p className="mt-3 text-muted-foreground">
                A criação de conta não pede cartão de crédito. Os planos pagos e seus preços ainda não estão disponíveis; quando forem lançados, os limites e valores de cada um aparecerão aqui e na área de Assinatura do seu workspace.
              </p>
            </div>
            <Button asChild size="lg" className="justify-self-start">
              <Link href="/signup">Criar conta</Link>
            </Button>
          </div>
        </section>

        {/* 10. Perguntas frequentes */}
        <section id="perguntas" aria-labelledby="faq-titulo" className="mx-auto w-full max-w-3xl scroll-mt-20 px-4 pb-24 sm:px-6">
          <p className="text-eyebrow text-brand">Perguntas frequentes</p>
          <h2 id="faq-titulo" className="text-editorial mt-3 text-4xl">Antes de começar</h2>
          <div className="mt-8 divide-y rounded-xl border bg-card shadow-xs">
            {FAQ.map((f) => (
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
          <div className="mx-auto grid w-full max-w-6xl justify-items-center gap-6 rounded-2xl border border-[#2f3747] bg-[#0b0e14] bg-[radial-gradient(70%_90%_at_50%_0%,rgb(130_149_232_/_0.18),transparent)] px-6 py-16 text-center text-[#e8e5df] sm:py-20">
            <LogoMark className="size-10 [&_rect]:fill-[#e8e5df] [&_path]:stroke-[#0b0e14] [&_circle]:fill-[#8295e8]" />
            <h2 id="cta-titulo" className="text-editorial max-w-2xl text-4xl sm:text-5xl">
              Sua próxima semana de conteúdo, <em className="text-[#b7a18a]">organizada hoje.</em>
            </h2>
            <Button asChild size="lg" className="bg-[#8295e8] text-[#0b0e14] hover:bg-[#97a7f0]">
              <Link href="/signup">
                Começar agora <ArrowRight aria-hidden />
              </Link>
            </Button>
          </div>
        </section>
      </main>

      <footer className="border-t">
        <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center justify-between gap-4 px-4 py-8 text-sm text-muted-foreground sm:px-6">
          <div className="flex items-center gap-3">
            <Logo />
            <span>© {new Date().getFullYear()} CriaFlow</span>
          </div>
          <nav aria-label="Institucional" className="flex gap-4">
            <Link href="/privacy" className="hover:text-foreground hover:underline">
              Privacidade
            </Link>
            <Link href="/terms" className="hover:text-foreground hover:underline">
              Termos
            </Link>
          </nav>
        </div>
      </footer>
    </div>
  );
}
