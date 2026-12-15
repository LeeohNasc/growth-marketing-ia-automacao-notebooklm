"use client";
import type * as React from "react";
import { I18nProvider } from "@/components/i18n-provider";
import { ThemeProvider } from "@/components/theme-provider";
import type { Locale } from "@/lib/i18n";
import { ConfirmProvider } from "@/components/ui/confirm";
import { ToastProvider } from "@/components/ui/toast";
import { TooltipProvider } from "@/components/ui/tooltip";
import { z } from "zod";

// CSP sem 'unsafe-eval': sem isto o zod v4 testa `new Function` (JIT) e o navegador registra uma violação por página.
z.config({ jitless: true });

export function Providers({ locale, children }: { locale: Locale; children: React.ReactNode }) {
  return (
    <I18nProvider locale={locale}>
    <ThemeProvider>
      <TooltipProvider delayDuration={300}>
        <ToastProvider>
          <ConfirmProvider>{children}</ConfirmProvider>
        </ToastProvider>
      </TooltipProvider>
    </ThemeProvider>
    </I18nProvider>
  );
}
