"use client";
import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check, Languages } from "lucide-react";
import { useI18n } from "@/components/i18n-provider";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { LOCALE_NAMES, LOCALE_SHORT, LOCALES, type Locale } from "@/lib/i18n";
import { setLocaleAction } from "@/lib/i18n/actions";
import { cn } from "@/lib/utils";

/**
 * Seletor de idioma (Português, English, Español). A escolha fica num cookie por 1 ano (gravado pelo servidor) e a
 * página é renderizada de novo no idioma escolhido. Cada opção aparece no próprio idioma e com `lang`, para leitores de tela.
 */
export function LanguageSwitcher({ className }: { className?: string }) {
  const { locale, t } = useI18n();
  const router = useRouter();
  const [pending, start] = useTransition();
  const choose = (next: Locale) => {
    if (next === locale) return;
    start(async () => {
      await setLocaleAction(next);
      router.refresh();
    });
  };
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-label={`${t.common.languageMenu}: ${LOCALE_NAMES[locale]}`}
          data-language-switcher
          className={cn("gap-1.5 px-2", pending && "opacity-60", className)}
        >
          <Languages aria-hidden />
          <span className="text-xs font-semibold">{LOCALE_SHORT[locale]}</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-48">
        <DropdownMenuLabel>{t.common.language}</DropdownMenuLabel>
        {LOCALES.map((l) => (
          <DropdownMenuItem key={l} onSelect={() => choose(l)} role="menuitemradio" aria-checked={l === locale} lang={l}>
            <span className="w-6 text-xs font-semibold text-muted-foreground">{LOCALE_SHORT[l]}</span>
            <span className="flex-1">{LOCALE_NAMES[l]}</span>
            {l === locale && <Check aria-hidden className="text-primary" />}
          </DropdownMenuItem>
        ))}
        {locale !== "pt-BR" && <p className="px-2 pb-1.5 pt-1 text-xs text-muted-foreground">{t.common.partialNotice}</p>}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
