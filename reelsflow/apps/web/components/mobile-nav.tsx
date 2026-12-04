"use client";
import { useState } from "react";
import { Menu } from "lucide-react";
import { AppNav } from "@/components/app-nav";
import { Logo } from "@/components/logo";
import { WorkspaceSwitcher, type Ws } from "@/components/workspace-switcher";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from "@/components/ui/sheet";

/** Menu em gaveta (abaixo de 1024 px): mesmo conteúdo da barra lateral, com o seletor de workspace. */
export function MobileNav({ slug, current, workspaces }: { slug: string; current: Ws; workspaces: Ws[] }) {
  const [open, setOpen] = useState(false);
  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <Button variant="ghost" size="icon" className="-ml-2 lg:hidden" aria-label="Abrir menu">
          <Menu className="size-5" />
        </Button>
      </SheetTrigger>
      <SheetContent aria-describedby={undefined}>
        <SheetTitle className="sr-only">Menu</SheetTitle>
        <div className="flex h-14 items-center px-5">
          <Logo href={`/w/${slug}/overview`} />
        </div>
        <div className="px-3 pb-4">
          <WorkspaceSwitcher current={current} workspaces={workspaces} />
        </div>
        <div className="flex-1 overflow-y-auto pb-6">
          <AppNav slug={slug} onNavigate={() => setOpen(false)} />
        </div>
      </SheetContent>
    </Sheet>
  );
}
