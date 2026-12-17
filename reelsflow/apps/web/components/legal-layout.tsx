import { Languages } from "lucide-react";
import { LanguageSwitcher } from "@/components/language-switcher";
import { Logo } from "@/components/logo";
import { getT } from "@/lib/i18n/server";

/**
 * Termos e Política: só em português até revisão jurídica das traduções. Em outro idioma, o aviso aparece no idioma
 * escolhido e o documento fica marcado como pt-BR (lang), para leitores de tela e tradutores do navegador.
 */
export async function LegalLayout({ title, updated, children }: { title: string; updated: string; children: React.ReactNode }) {
  const { locale, t } = await getT();
  return (
    <div className="min-h-dvh">
      <header className="mx-auto flex max-w-3xl items-center justify-between px-4 py-4 sm:px-6">
        <Logo />
        <LanguageSwitcher />
      </header>
      <main lang="pt-BR" className="mx-auto grid max-w-3xl gap-4 px-4 pb-16 sm:px-6">
        {locale !== "pt-BR" && (
          <div role="note" lang={locale} data-legal-language-notice className="flex gap-3 rounded-lg border bg-card px-4 py-3 text-sm">
            <Languages className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
            <div>
              <p className="font-medium">{t.legal.ptOnlyTitle}</p>
              <p className="mt-0.5 text-muted-foreground">{t.legal.ptOnlyText}</p>
            </div>
          </div>
        )}
        <div role="note" className="rounded-lg border border-warning/40 bg-warning/10 px-4 py-3 text-sm text-warning">
          Rascunho elaborado sem revisão jurídica. Deve ser revisado por advogado, completado com os dados do controlador e o contato do
          encarregado (DPO) antes do uso em produção ou do envio ao App Review.
        </div>
        <h1 className="text-3xl font-semibold tracking-tight">{title}</h1>
        <p className="text-sm text-muted-foreground">Última atualização: {updated}</p>
        <article className="grid gap-4 text-sm leading-relaxed [&_h2]:mt-4 [&_h2]:text-lg [&_h2]:font-semibold [&_li]:ml-5 [&_li]:list-disc">{children}</article>
      </main>
    </div>
  );
}
