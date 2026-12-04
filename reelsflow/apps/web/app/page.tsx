import type { Metadata } from "next";
import Link from "next/link";
import {
  CalendarClock,
  ChartColumn,
  Columns2,
  FolderOpen,
  ListChecks,
  Megaphone,
  Newspaper,
  ShieldCheck,
  SquarePen,
  UploadCloud,
} from "lucide-react";
import { Logo } from "@/components/logo";
import { ThemeToggle } from "@/components/theme-toggle";
import { Button } from "@/components/ui/button";

export const metadata: Metadata = {
  title: { absolute: "CriaFlow · Agende e publique vídeos curtos no automático" },
  description:
    "Envie seus vídeos uma vez, defina horários e legendas e acompanhe cada publicação em um calendário. Conexão por OAuth oficial, sem pedir a senha das suas redes.",
  openGraph: { title: "CriaFlow", description: "Seus vídeos. Suas regras. Tudo no automático.", type: "website", locale: "pt_BR" },
};

/** Só recursos que existem no produto hoje. */
const FEATURES = [
  { icon: SquarePen, title: "Publicação rápida", text: "Escolha o vídeo, ajuste a legenda, veja a prévia por rede e agende em uma única tela." },
  { icon: CalendarClock, title: "Calendário", text: "Visão de mês, semana, dia e lista. Arraste para reagendar, com aviso de conflito de horário." },
  { icon: FolderOpen, title: "Biblioteca", text: "Envie vários vídeos de uma vez, organize em coleções e veja a compatibilidade de cada arquivo." },
  { icon: Megaphone, title: "Campanhas", text: "Defina dias e horários; o CriaFlow distribui os vídeos e mantém a fila preenchida." },
  { icon: ListChecks, title: "Fila de publicação", text: "Cada publicação com sua situação: agendada, em andamento, publicada ou com problema, e o motivo." },
  { icon: ChartColumn, title: "Resultados", text: "Visualizações, curtidas, comentários e compartilhamentos sincronizados das redes. Nada é estimado." },
  { icon: Newspaper, title: "Card Editorial", text: "Transforme foto ou vídeo em post com manchete, sua foto de perfil e @, em 4:5, 1:1 ou 9:16." },
  { icon: Columns2, title: "Tela dividida", text: "Junte dois vídeos em um Reel vertical, com proporção, enquadramento, trechos e áudio ajustáveis." },
];

const STEPS = [
  { title: "Conecte suas contas", text: "Autorize cada rede pelo login oficial dela. Você pode revogar o acesso quando quiser." },
  { title: "Envie os vídeos", text: "Arraste os arquivos para a Biblioteca. Duplicados são avisados antes do envio." },
  { title: "Defina quando publicar", text: "Agende um vídeo avulso ou crie uma campanha com dias e horários fixos." },
  { title: "Acompanhe", text: "Veja tudo no calendário e na fila; os resultados aparecem conforme as redes atualizam as métricas." },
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

/** Ilustração da interface feita com os próprios componentes visuais (sem dados reais nem números de desempenho). */
function ProductIllustration() {
  const days = ["Seg", "Ter", "Qua", "Qui", "Sex", "Sáb", "Dom"];
  const items: Record<number, { t: string; n: string; tone: string }[]> = {
    0: [{ t: "09:00", n: "Bastidores", tone: "bg-success" }],
    1: [{ t: "12:00", n: "Dica rápida", tone: "bg-success" }],
    2: [{ t: "18:30", n: "Tutorial", tone: "bg-info" }],
    3: [
      { t: "09:00", n: "Antes e depois", tone: "bg-muted-foreground" },
      { t: "18:30", n: "Perguntas", tone: "bg-muted-foreground" },
    ],
    4: [{ t: "12:00", n: "Making of", tone: "bg-muted-foreground" }],
    5: [{ t: "10:00", n: "Tour", tone: "bg-muted-foreground" }],
  };
  return (
    <figure className="relative pb-6 sm:pr-10">
      <div aria-hidden className="overflow-hidden rounded-2xl border bg-card shadow-lg">
        <div className="flex items-center gap-1.5 border-b bg-sidebar px-4 py-2.5">
          <span className="size-2.5 rounded-full bg-border-strong" />
          <span className="size-2.5 rounded-full bg-border-strong" />
          <span className="size-2.5 rounded-full bg-border-strong" />
          <span className="ml-3 text-xs text-muted-foreground">Calendário · semana</span>
        </div>
        <div className="grid grid-cols-[repeat(7,minmax(0,1fr))] text-[0.6875rem]">
          {days.map((d, i) => (
            <div key={d} className="min-h-44 border-r p-1.5 last:border-r-0 sm:min-h-56">
              <p className="mb-1.5 font-medium text-muted-foreground">{d}</p>
              {(items[i] ?? []).map((it) => (
                <div key={it.n} className="mb-1 grid min-w-0 gap-0.5 rounded-md border bg-background px-1.5 py-1 shadow-xs">
                  <span className="flex items-center gap-1 font-medium tabular-nums">
                    <span className={`size-1.5 shrink-0 rounded-full ${it.tone}`} />
                    {it.t}
                  </span>
                  <span className="truncate text-muted-foreground">{it.n}</span>
                </div>
              ))}
            </div>
          ))}
        </div>
      </div>
      {/* Prévia de post sobreposta (exemplo genérico) */}
      <div aria-hidden className="absolute -bottom-2 right-0 hidden w-40 overflow-hidden rounded-xl border bg-card shadow-lg sm:block">
        <div className="flex items-center gap-1.5 px-2 py-1.5">
          <span className="grid size-5 place-items-center rounded-full bg-primary/12 text-[0.5625rem] font-semibold text-primary-on-tint">S</span>
          <span className="truncate text-[0.625rem] font-semibold">Seu perfil</span>
          <span className="truncate text-[0.625rem] text-muted-foreground">@seuperfil</span>
        </div>
        <div className="grid gap-1 px-2 pb-1.5">
          <span className="h-1.5 w-full rounded bg-muted" />
          <span className="h-1.5 w-2/3 rounded bg-muted" />
        </div>
        <div className="aspect-[9/12] bg-gradient-to-br from-primary/70 via-chart-2/60 to-chart-1/70" />
      </div>
      <figcaption className="mt-3 text-xs text-muted-foreground sm:mt-6">Ilustração da interface. Os nomes são exemplos.</figcaption>
    </figure>
  );
}

export default function HomePage() {
  return (
    <div className="flex min-h-dvh flex-col">
      <a href="#conteudo-principal" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-card focus:px-3 focus:py-2 focus:shadow-md">
        Pular para o conteúdo
      </a>
      <header className="sticky top-0 z-30 border-b border-transparent bg-background/85 backdrop-blur supports-[backdrop-filter]:bg-background/70">
        <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center justify-between gap-y-2 px-4 py-3 sm:px-6">
          <Logo />
          <nav aria-label="Seções" className="hidden items-center gap-6 text-sm text-muted-foreground md:flex">
            <a href="#recursos" className="hover:text-foreground">
              Recursos
            </a>
            <a href="#como-funciona" className="hover:text-foreground">
              Como funciona
            </a>
            <a href="#planos" className="hover:text-foreground">
              Planos
            </a>
            <a href="#perguntas" className="hover:text-foreground">
              Perguntas
            </a>
          </nav>
          <div className="flex items-center gap-1 sm:gap-2">
            <ThemeToggle />
            <Button asChild variant="ghost">
              <Link href="/login">Entrar</Link>
            </Button>
            <Button asChild>
              <Link href="/signup">Criar conta</Link>
            </Button>
          </div>
        </div>
      </header>

      <main id="conteudo-principal" className="flex-1">
        {/* Hero */}
        <section className="mx-auto grid w-full max-w-6xl items-center gap-12 px-4 pb-16 pt-12 sm:px-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)] lg:pt-20">
          <div>
            <p className="text-sm font-medium text-primary-on-tint">Publicação automática de vídeos curtos</p>
            <h1 className="text-display mt-3">Seus vídeos. Suas regras. Tudo no automático.</h1>
            <p className="mt-5 max-w-xl text-lg text-muted-foreground">
              Envie seus vídeos uma única vez, configure os horários e deixe o CriaFlow organizar e publicar seu conteúdo nas redes sociais conectadas.
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <Button asChild size="lg">
                <Link href="/signup">Começar agora</Link>
              </Button>
              <Button asChild size="lg" variant="outline">
                <a href="#como-funciona">Ver como funciona</a>
              </Button>
            </div>
            <p className="mt-4 text-sm text-muted-foreground">Em desenvolvimento. Integrações com redes sociais dependem de aprovação das plataformas.</p>
          </div>
          <ProductIllustration />
        </section>

        {/* Benefícios */}
        <section aria-labelledby="beneficios" className="border-y bg-card/50">
          <h2 id="beneficios" className="sr-only">
            Benefícios
          </h2>
          <ul className="mx-auto grid w-full max-w-6xl gap-8 px-4 py-12 sm:grid-cols-3 sm:px-6">
            {[
              { icon: UploadCloud, title: "Envie uma vez", text: "Selecione dezenas de vídeos de uma só vez e acompanhe o progresso de cada um." },
              { icon: CalendarClock, title: "Defina as regras", text: "Escolha frequência, horários e legendas padrão. O calendário é gerado automaticamente." },
              { icon: ShieldCheck, title: "APIs oficiais", text: "Conexão por OAuth oficial. Nunca pedimos a senha das suas redes sociais." },
            ].map(({ icon: Icon, title, text }) => (
              <li key={title} className="flex gap-4">
                <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-primary/12 text-primary-on-tint">
                  <Icon className="size-5" aria-hidden />
                </span>
                <div>
                  <h3 className="font-medium">{title}</h3>
                  <p className="mt-1 text-sm text-muted-foreground">{text}</p>
                </div>
              </li>
            ))}
          </ul>
        </section>

        {/* Recursos */}
        <section id="recursos" aria-labelledby="recursos-titulo" className="mx-auto w-full max-w-6xl scroll-mt-20 px-4 py-20 sm:px-6">
          <div className="max-w-2xl">
            <p className="text-eyebrow text-muted-foreground">Recursos</p>
            <h2 id="recursos-titulo" className="mt-2 text-3xl font-semibold tracking-tight">
              Do envio ao resultado, no mesmo lugar
            </h2>
          </div>
          <ul className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {FEATURES.map(({ icon: Icon, title, text }) => (
              <li key={title} className="rounded-xl border bg-card p-5 shadow-xs">
                <Icon className="size-5 text-primary-on-tint" aria-hidden />
                <h3 className="mt-3 font-medium">{title}</h3>
                <p className="mt-1 text-sm text-muted-foreground">{text}</p>
              </li>
            ))}
          </ul>
        </section>

        {/* Como funciona */}
        <section id="como-funciona" aria-labelledby="como-titulo" className="scroll-mt-20 border-y bg-card/50">
          <div className="mx-auto w-full max-w-6xl px-4 py-20 sm:px-6">
            <p className="text-eyebrow text-muted-foreground">Como funciona</p>
            <h2 id="como-titulo" className="mt-2 text-3xl font-semibold tracking-tight">
              Quatro passos
            </h2>
            <ol className="mt-10 grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
              {STEPS.map((s, i) => (
                <li key={s.title} className="grid content-start gap-2">
                  <span className="grid size-8 place-items-center rounded-full bg-foreground text-sm font-semibold text-background">{i + 1}</span>
                  <h3 className="font-medium">{s.title}</h3>
                  <p className="text-sm text-muted-foreground">{s.text}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        {/* Planos: sem preços enquanto não houver tabela comercial definida. */}
        <section id="planos" aria-labelledby="planos-titulo" className="mx-auto w-full max-w-6xl scroll-mt-20 px-4 py-20 sm:px-6">
          <div className="grid gap-8 rounded-2xl border bg-card p-6 shadow-sm sm:p-10 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-center">
            <div className="max-w-2xl">
              <p className="text-eyebrow text-muted-foreground">Planos</p>
              <h2 id="planos-titulo" className="mt-2 text-3xl font-semibold tracking-tight">
                Comece pelo plano inicial
              </h2>
              <p className="mt-3 text-muted-foreground">
                A criação de conta não pede cartão de crédito. Os planos pagos e seus preços ainda não estão disponíveis; quando forem lançados, os limites e valores de cada um aparecerão aqui e na área de Assinatura do seu workspace.
              </p>
            </div>
            <Button asChild size="lg" className="justify-self-start">
              <Link href="/signup">Criar conta</Link>
            </Button>
          </div>
        </section>

        {/* Perguntas frequentes */}
        <section id="perguntas" aria-labelledby="faq-titulo" className="mx-auto w-full max-w-3xl scroll-mt-20 px-4 pb-20 sm:px-6">
          <p className="text-eyebrow text-muted-foreground">Perguntas frequentes</p>
          <h2 id="faq-titulo" className="mt-2 text-3xl font-semibold tracking-tight">
            Antes de começar
          </h2>
          <div className="mt-8 divide-y rounded-xl border bg-card shadow-xs">
            {FAQ.map((f) => (
              <details key={f.q} className="group px-5 py-4">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-4 font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
                  {f.q}
                  <span aria-hidden className="text-muted-foreground transition-transform group-open:rotate-45">
                    +
                  </span>
                </summary>
                <p className="mt-2 text-sm text-muted-foreground">{f.a}</p>
              </details>
            ))}
          </div>
        </section>

        {/* CTA final */}
        <section className="border-t bg-card/50">
          <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center justify-between gap-6 px-4 py-14 sm:px-6">
            <h2 className="max-w-xl text-2xl font-semibold tracking-tight">Organize a próxima semana de vídeos em poucos minutos.</h2>
            <Button asChild size="lg">
              <Link href="/signup">Começar agora</Link>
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
