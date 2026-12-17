"use client";
import Image from "next/image";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

import type { Messages } from "@/lib/i18n";

const IDS = ["comando", "compositor", "calendario", "estudio", "resultados"] as const;

/** Demonstração com capturas da interface real (workspace de exemplo, dados fictícios). */
export function ProductDemo({ screens }: { screens: Messages["landing"]["demoScreens"] }) {
  const SCREENS = IDS.map((id) => ({ id, ...screens[id] }));
  return (
    <Tabs defaultValue="comando" className="grid gap-5">
      <TabsList className="mx-auto flex h-auto w-fit max-w-full flex-wrap justify-center">
        {SCREENS.map((s) => (
          <TabsTrigger key={s.id} value={s.id}>
            {s.label}
          </TabsTrigger>
        ))}
      </TabsList>
      {SCREENS.map((s, i) => (
        <TabsContent key={s.id} value={s.id} className="mt-0">
          <div className="overflow-hidden rounded-xl border bg-card shadow-lg">
            <Image src={`/landing/${s.id}.webp`} alt={s.alt} width={1440} height={900} priority={i === 0} sizes="(min-width: 1200px) 1152px, 100vw" className="h-auto w-full" />
          </div>
        </TabsContent>
      ))}
    </Tabs>
  );
}
