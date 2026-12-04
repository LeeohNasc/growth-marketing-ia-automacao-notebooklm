import { JOB_STATUS_LABELS, JOB_STATUS_TONE, type JobStatus } from "@reelsflow/domain";
import { Badge } from "@/components/ui/badge";

const VARIANT = { neutral: "secondary", progress: "default", success: "success", warning: "warning", danger: "destructive" } as const;

/** Status da publicação: selo com ponto da mesma cor e o texto do estado (nunca só a cor). */
export function JobStatusBadge({ status, className }: { status: JobStatus; className?: string }) {
  return (
    <Badge variant={VARIANT[JOB_STATUS_TONE[status]]} dot className={className}>
      {JOB_STATUS_LABELS[status]}
    </Badge>
  );
}

export const STATUS_DOT: Record<string, string> = {
  neutral: "bg-muted-foreground",
  progress: "bg-primary",
  success: "bg-success",
  warning: "bg-warning",
  danger: "bg-destructive",
};
