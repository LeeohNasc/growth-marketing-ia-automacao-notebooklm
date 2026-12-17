import { FlaskConical } from "lucide-react";
import { SOCIAL_PLATFORM_LABELS, type SocialPlatform } from "@reelsflow/domain";
import { cn } from "@/lib/utils";

/** true para contas simuladas (platform "mock"): nada é publicado fora do Zellon AI. */
export function isSimulatedPlatform(platform: string | null | undefined): boolean {
  return platform === "mock";
}

/**
 * Selo explícito de conta/publicação simulada: ícone + texto (nunca só cor), borda tracejada
 * para diferenciar de qualquer status real.
 */
export function SimulatedBadge({ className }: { className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full border border-dashed border-warning/60 bg-warning/10 px-2 py-0.5 text-xs font-medium text-warning",
        className,
      )}
      title="Conta de teste: nada é publicado em redes reais e não conta nos resultados."
    >
      <FlaskConical className="size-3" aria-hidden="true" />
      Simulada · teste
    </span>
  );
}

/** Nome da rede ou, para contas simuladas, o selo de teste. */
export function PlatformLabel({ platform, className }: { platform: string | null | undefined; className?: string }) {
  if (!platform) return null;
  if (isSimulatedPlatform(platform)) return <SimulatedBadge className={className} />;
  return <span className={className}>{SOCIAL_PLATFORM_LABELS[platform as SocialPlatform] ?? platform}</span>;
}
