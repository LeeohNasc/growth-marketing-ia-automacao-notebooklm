"use client";
import Image from "next/image";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

const SCREENS = [
  { id: "comando", label: "Central de comando", alt: "Visão geral do CriaFlow: pendências que precisam de atenção, agenda, publicações recentes e indicadores." },
  { id: "compositor", label: "Compositor", alt: "Publicação rápida: escolha do vídeo na Biblioteca, legenda e prévia aproximada por rede." },
  { id: "calendario", label: "Calendário", alt: "Calendário editorial com publicações agendadas por dia." },
  { id: "estudio", label: "Estúdio", alt: "Editor de tela dividida com prévia vertical, divisão e enquadramento." },
  { id: "resultados", label: "Resultados", alt: "Resultados com métricas sincronizadas das redes." },
] as const;

/** Demonstração com capturas da interface real (workspace de exemplo, dados fictícios). */
export function ProductDemo() {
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
          <div className="overflow-hidden rounded-xl border border-border-strong bg-[#0b0e14] shadow-lg ring-1 ring-black/5">
            <Image src={`/landing/${s.id}.webp`} alt={s.alt} width={1440} height={900} priority={i === 0} sizes="(min-width: 1200px) 1152px, 100vw" className="h-auto w-full" />
          </div>
        </TabsContent>
      ))}
    </Tabs>
  );
}
