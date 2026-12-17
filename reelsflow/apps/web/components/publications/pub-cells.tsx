import { FileImage, Film, ImageOff } from "lucide-react";
import { NetworkIcon } from "@/components/network-icon";
import { SimulatedBadge, isSimulatedPlatform } from "@/components/platform-label";
import type { JobListItem } from "@/lib/jobs";
import { ERROR_CLASS_LABELS, friendlyError } from "@/lib/labels";
import { cn } from "@/lib/utils";

/**
 * Células compartilhadas da área Publicações (Fila e Publicadas), no desktop (tabela) e no celular (cartões).
 * Sem hooks: usadas tanto em componentes de servidor quanto de cliente.
 */

/** Miniatura do conteúdo (URL assinada no servidor); sem ela, ícone do tipo de mídia. */
export function PubThumb({ url, kind, className }: { url?: string; kind: JobListItem["mediaKind"]; className?: string }) {
  const Icon = kind === "image" ? FileImage : kind === "video" ? Film : ImageOff;
  return (
    <span className={cn("relative grid h-11 w-9 shrink-0 place-items-center overflow-hidden rounded-md bg-muted", className)}>
      {url ? (
        // eslint-disable-next-line @next/next/no-img-element -- URL assinada do storage
        <img src={url} alt="" className="size-full object-cover" />
      ) : (
        <Icon className="size-4 text-muted-foreground" aria-hidden />
      )}
    </span>
  );
}

/** Conteúdo: miniatura + nome da mídia + campanha. */
export function ContentCell({ job, thumb }: { job: JobListItem; thumb?: string }) {
  return (
    <div className="flex min-w-0 items-center gap-2.5">
      <PubThumb url={thumb} kind={job.mediaKind} />
      <div className="grid min-w-0">
        <span className="truncate font-medium" title={job.media ?? undefined}>
          {job.media ?? "Mídia removida"}
        </span>
        <span className="truncate text-xs text-muted-foreground">{job.campaign ?? "Sem campanha"}</span>
      </div>
    </div>
  );
}

/** Perfil: ícone da rede + nome da conta; contas simuladas levam o selo de teste (nunca só cor). */
export function ProfileCell({ job }: { job: JobListItem }) {
  return (
    <div className="flex min-w-0 items-center gap-2">
      <NetworkIcon platform={job.platform} className="size-5" />
      <span className="min-w-0 truncate">{job.account ?? "Conta removida"}</span>
      {isSimulatedPlatform(job.platform) && <SimulatedBadge className="shrink-0" />}
    </div>
  );
}

const PROBLEM = new Set(["failed_retryable", "failed_permanent", "uncertain", "needs_review"]);

/**
 * Motivo exibido sob o status. Só usa o que o banco registra (classe do erro e nº de tentativas);
 * nunca inventa causa. Falha temporária usa a frase amigável (o próprio worker tenta de novo).
 * Falha definitiva / revisão / incerto usam o rótulo neutro da classe, porque as frases amigáveis
 * prometem nova tentativa automática, o que não vale para esses estados.
 */
export function reasonFor(job: JobListItem): { text: string; tone: "danger" | "warning" } | null {
  if (!PROBLEM.has(job.status)) return null;
  const tone = job.status === "failed_permanent" ? "danger" : "warning";
  const attempts = job.attempt_count > 0 ? ` · ${job.attempt_count} ${job.attempt_count === 1 ? "tentativa" : "tentativas"}` : "";
  if (job.status === "failed_retryable") return { text: (friendlyError(job.last_error_class) ?? "Nova tentativa automática agendada.") + attempts, tone };
  if (job.last_error_class) return { text: (ERROR_CLASS_LABELS[job.last_error_class] ?? "Erro não classificado") + attempts, tone };
  if (job.status === "uncertain") return { text: "Confirme na rede se saiu antes de tentar de novo.", tone };
  if (job.status === "needs_review") return { text: "Aguarda sua revisão. Abra os detalhes.", tone };
  return { text: `Sem motivo registrado${attempts}`, tone };
}

export function ReasonLine({ job, className }: { job: JobListItem; className?: string }) {
  const r = reasonFor(job);
  if (!r) return null;
  return (
    <p
      className={cn("mt-1 line-clamp-2 text-xs", r.tone === "danger" ? "text-destructive" : "text-warning", className)}
      title={job.last_error_message ? `${r.text} — ${job.last_error_message}` : r.text}
    >
      {r.text}
    </p>
  );
}

export const isDangerRow = (j: JobListItem) => j.status === "failed_permanent";
