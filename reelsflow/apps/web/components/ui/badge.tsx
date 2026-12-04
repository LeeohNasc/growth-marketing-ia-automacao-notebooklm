import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

/** Selo de status. `dot` acrescenta um ponto da mesma cor (lê-se melhor em listas densas). */
const badgeVariants = cva("inline-flex max-w-full items-center gap-1.5 whitespace-nowrap rounded-full border px-2 py-0.5 text-xs font-medium [&_svg]:size-3", {
  variants: {
    variant: {
      default: "border-transparent bg-primary-soft text-primary-on-tint",
      secondary: "border-transparent bg-secondary text-secondary-foreground",
      outline: "text-muted-foreground",
      warning: "border-transparent bg-warning/12 text-warning",
      success: "border-transparent bg-success/12 text-success",
      destructive: "border-transparent bg-destructive/12 text-destructive",
      info: "border-transparent bg-info/12 text-info",
      pending: "border-transparent bg-secondary text-pending",
      processing: "border-transparent bg-processing/12 text-processing",
      ai: "border-transparent bg-ai-soft text-ai",
    },
  },
  defaultVariants: { variant: "default" },
});

export function Badge({ className, variant, dot, children, ...props }: React.HTMLAttributes<HTMLSpanElement> & VariantProps<typeof badgeVariants> & { dot?: boolean }) {
  return (
    <span className={cn(badgeVariants({ variant }), className)} {...props}>
      {dot && <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-current" />}
      {children}
    </span>
  );
}
export { badgeVariants };
