import { formatBytes } from "@reelsflow/domain";
import type { StorageCapacity } from "@/lib/limits";
import { cn } from "@/lib/utils";

/**
 * Armazenamento do workspace (fonte única: RPC storage_capacity — a mesma do Início, Biblioteca e Assinatura).
 * Sem leitura: diz que está indisponível; nunca mostra "0 usados" inventado.
 */
export function StorageMeter({ cap, compact = false, className }: { cap: StorageCapacity | null | undefined; compact?: boolean; className?: string }) {
  if (!cap) {
    return (
      <p className={cn("text-xs text-muted-foreground", className)} data-testid="storage-meter">
        Uso do armazenamento indisponível no momento.
      </p>
    );
  }
  const pct = cap.limit_bytes > 0 ? Math.min(100, (cap.used_bytes / cap.limit_bytes) * 100) : 100;
  const free = Math.max(0, cap.limit_bytes - cap.used_bytes);
  const tone = pct >= 95 || cap.service_full ? "bg-destructive" : pct >= 80 ? "bg-warning" : "bg-primary";
  return (
    <div className={cn("grid gap-1", className)} data-testid="storage-meter">
      <div className="flex flex-wrap items-baseline justify-between gap-x-2 text-xs">
        <span className={compact ? "text-muted-foreground" : "font-medium"}>Armazenamento</span>
        <span className="text-tech text-muted-foreground">
          {formatBytes(cap.used_bytes)} de {formatBytes(cap.limit_bytes)} · {free > 0 ? `${formatBytes(free)} livres` : "limite atingido"}
        </span>
      </div>
      <div
        className="h-1.5 overflow-hidden rounded-full bg-muted"
        role="meter"
        aria-label="Armazenamento usado"
        aria-valuemin={0}
        aria-valuemax={cap.limit_bytes}
        aria-valuenow={cap.used_bytes}
        aria-valuetext={`${formatBytes(cap.used_bytes)} de ${formatBytes(cap.limit_bytes)}`}
      >
        <div className={cn("h-full rounded-full", tone)} style={{ width: `${pct}%` }} />
      </div>
      {!compact && <p className="text-[11px] text-muted-foreground">Até {formatBytes(cap.max_file_bytes)} por arquivo.</p>}
      {cap.service_full && <p className="text-[11px] text-destructive">O armazenamento do serviço está cheio; novos envios ficam bloqueados.</p>}
    </div>
  );
}
