import * as React from "react";
import Link from "next/link";
import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Indicador numérico. `value` null mostra "—" com o motivo em `hint` (nunca um zero inventado).
 * Com `href`, o card inteiro vira link.
 */
export function StatCard({
  label,
  value,
  hint,
  icon: Icon,
  href,
  tone = "default",
  className,
}: {
  label: string;
  value: React.ReactNode | null;
  hint?: React.ReactNode;
  icon?: LucideIcon;
  href?: string;
  tone?: "default" | "warning" | "destructive" | "success";
  className?: string;
}) {
  const body = (
    <>
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm text-muted-foreground">{label}</span>
        {Icon && (
          <Icon
            aria-hidden
            className={cn(
              "size-4 text-muted-foreground",
              tone === "warning" && "text-warning",
              tone === "destructive" && "text-destructive",
              tone === "success" && "text-success",
            )}
          />
        )}
      </div>
      <div className={cn("text-metric mt-2", value === null && "text-muted-foreground")}>{value === null ? "—" : value}</div>
      {hint && <div className="mt-1 text-xs text-muted-foreground">{hint}</div>}
    </>
  );
  const cls = cn("block rounded-xl border bg-card p-4 shadow-xs", className);
  return href ? (
    <Link href={href} className={cn(cls, "transition-[border-color,box-shadow] hover:border-border-strong hover:shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring")}>
      {body}
    </Link>
  ) : (
    <div className={cls}>{body}</div>
  );
}
