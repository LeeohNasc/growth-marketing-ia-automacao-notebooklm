import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Lock } from "lucide-react";
import { Logo } from "@/components/logo";
import { ThemeToggle } from "@/components/theme-toggle";
import { requireUser } from "@/lib/session";
import { getGate } from "./data";
import { AdminMfa } from "./mfa";
import { AdminNav } from "./nav";

export const metadata: Metadata = { title: "Supervisão da plataforma", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

/**
 * Porta do painel (antes de qualquer conteúdo administrativo): a decisão vem do banco (platform_admin_gate).
 * Quem não é o administrador recebe 404 — nem o menu é enviado. O administrador sem segundo fator vê só a
 * tela do código. Cada página ainda chama funções que revalidam papel + aal2 no banco.
 */
export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  await requireUser();
  const gate = await getGate();
  if (gate === "mfa_required") return <AdminMfa />;
  if (gate !== "ok") notFound();

  // Homologação = o site de demonstração (criaflow-demo) ou qualquer ambiente que não seja a produção comercial.
  const site = process.env.NEXT_PUBLIC_SITE_URL ?? "";
  const env = process.env.VERCEL_ENV === "production" && !site.includes("criaflow-demo") ? "Produção" : "Homologação";

  return (
    <div className="min-h-dvh md:grid md:grid-cols-[15rem_1fr]">
      <aside className="hidden border-r bg-card/40 md:flex md:flex-col md:gap-6 md:px-3 md:py-5">
        <div className="px-2">
          <Logo href="/admin" />
        </div>
        <AdminNav variant="side" />
        <div className="mt-auto grid gap-2 px-2 text-xs text-muted-foreground">
          <span className="inline-flex w-fit items-center gap-1.5 rounded-full border px-2 py-0.5">
            <span className="size-1.5 rounded-full bg-warning" aria-hidden />
            {env}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <Lock className="size-3.5" aria-hidden /> Leitura · ações auditadas
          </span>
          <div className="flex items-center justify-between">
            <Link href="/w" className="hover:text-foreground">
              Voltar ao app
            </Link>
            <ThemeToggle />
          </div>
        </div>
      </aside>

      <div className="min-w-0">
        <header className="grid gap-3 border-b px-4 py-3 md:hidden">
          <div className="flex items-center justify-between gap-2">
            <Logo href="/admin" />
            <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <span className="rounded-full border px-2 py-0.5">{env}</span>
              <ThemeToggle />
            </div>
          </div>
          <AdminNav variant="top" />
        </header>
        <main className="mx-auto grid w-full min-w-0 max-w-6xl grid-cols-[minmax(0,1fr)] gap-5 px-4 pb-16 pt-5 sm:px-6 [&_.grid>*]:min-w-0">{children}</main>
      </div>
    </div>
  );
}
