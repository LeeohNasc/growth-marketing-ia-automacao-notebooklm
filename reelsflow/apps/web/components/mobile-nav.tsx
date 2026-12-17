"use client";
import { useState } from "react";
import { Menu } from "lucide-react";
import { SidebarBody, type SidebarProps } from "@/components/app-sidebar";
import { useI18n } from "@/components/i18n-provider";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from "@/components/ui/sheet";

/** Menu em gaveta (abaixo de 1024 px): o mesmo conteúdo escuro da barra lateral. */
export function MobileNav({ trigger, ...p }: SidebarProps & { trigger?: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const { t } = useI18n();
  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        {trigger ?? (
        <Button variant="ghost" size="icon" className="-ml-2 lg:hidden" aria-label={t.shell.openMenu}>
          <Menu className="size-5" />
        </Button>
        )}
      </SheetTrigger>
      <SheetContent closeLabel="Fechar menu" aria-describedby={undefined} className="cf-sidebar flex flex-col border-0 p-0">
        <SheetTitle className="sr-only">{t.shell.menu}</SheetTitle>
        <SidebarBody {...p} onNavigate={() => setOpen(false)} />
      </SheetContent>
    </Sheet>
  );
}
