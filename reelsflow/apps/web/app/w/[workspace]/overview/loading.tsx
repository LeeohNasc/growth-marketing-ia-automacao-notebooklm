import { Skeleton } from "@/components/ui/skeleton";

/** Esqueleto do Início enquanto os dados carregam (mesma grade da página). */
export default function Loading() {
  return (
    <div className="grid max-w-page gap-6" aria-busy="true" aria-label="Carregando o Início">
      <div className="grid gap-2">
        <Skeleton className="h-9 w-40" />
        <Skeleton className="h-5 w-full max-w-xl" />
      </div>
      <Skeleton className="h-36 w-full rounded-2xl" />
      <div className="grid auto-cols-[minmax(8.75rem,1fr)] grid-flow-col gap-2 overflow-hidden">
        {Array.from({ length: 7 }, (_, i) => <Skeleton key={i} className="h-32 rounded-xl" />)}
      </div>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-32 rounded-2xl" />)}
      </div>
      <div className="grid gap-5 xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <Skeleton className="h-80 rounded-2xl" />
        <Skeleton className="h-80 rounded-2xl" />
      </div>
    </div>
  );
}
