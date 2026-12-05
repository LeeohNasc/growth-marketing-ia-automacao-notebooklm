"use client";
import { useActionState, useTransition, useState } from "react";
import { useRouter } from "next/navigation";
import { MOCK_BEHAVIORS, MOCK_BEHAVIOR_LABELS, type MockBehavior } from "@reelsflow/connectors";
import { Field, FormMessage, SubmitButton } from "@/components/form";
import { TechDetails } from "@/components/tech-details";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input, NativeSelect } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { initialActionState } from "@/lib/action-state";
import { createSimulatedAccountAction, deleteAccountAction, disconnectAccountAction, startZernioConnectAction, updateAccountAction } from "./actions";
import { useConfirm } from "@/components/ui/confirm";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { MoreHorizontal, Trash2, Unplug } from "lucide-react";

export function CreateSimulatedForm({ slug }: { slug: string }) {
  const [state, action] = useActionState(createSimulatedAccountAction, initialActionState);
  return (
    <form action={action} className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
      <input type="hidden" name="slug" value={slug} />
      <div className="sm:col-span-3">
        <FormMessage state={state} />
      </div>
      <Field label="Nome" name="name" placeholder="Ex.: Perfil de teste" error={state.fieldErrors?.name} />
      <div className="grid gap-2">
        <Label htmlFor="behavior">Comportamento simulado</Label>
        <NativeSelect id="behavior" name="behavior" defaultValue="success">
          {MOCK_BEHAVIORS.map((b) => (
            <option key={b} value={b}>
              {MOCK_BEHAVIOR_LABELS[b]}
            </option>
          ))}
        </NativeSelect>
      </div>
      <SubmitButton pendingText="Criando…">Adicionar</SubmitButton>
    </form>
  );
}

type Acc = {
  id: string;
  display_name: string;
  username: string | null;
  avatar_url: string | null;
  token_expires_at: string | null;
  provider: "native" | "zernio";
  platform: string;
  status: string;
  paused: boolean;
  min_spacing_minutes: number;
  behavior: string | null;
  capabilities: { capability: string; granted: boolean }[];
};

const PLATFORM_NAME: Record<string, string> = { instagram: "Instagram", facebook: "Página do Facebook", mock: "Simulada", tiktok: "TikTok", youtube: "YouTube" };

const dateFmt = new Intl.DateTimeFormat("pt-BR", { day: "2-digit", month: "short", year: "numeric" });

export function AccountRow({ slug, acc, canManage, metaEnabled, igEnabled, zernioEnabled }: { slug: string; acc: Acc; canManage: boolean; metaEnabled: boolean; igEnabled: boolean; zernioEnabled: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const ask = useConfirm();
  const [msg, setMsg] = useState<string | null>(null);
  const run = (fn: () => Promise<{ ok: boolean; message?: string }>) =>
    start(async () => {
      const r = await fn();
      setMsg(r.ok ? null : (r.message ?? "Erro."));
      router.refresh();
    });
  const missing = acc.capabilities.filter((c) => !c.granted);
  const expired = acc.token_expires_at !== null && Date.parse(acc.token_expires_at) <= Date.now();
  const needsReconnect = acc.status !== "active" || missing.length > 0 || expired;
  const canReconnect = acc.provider === "native" && needsReconnect && (acc.platform === "instagram" ? igEnabled : acc.platform === "facebook" && metaEnabled);
  return (
    <li className="grid gap-3 px-4 py-4 text-sm">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
        <div className="flex min-w-0 flex-1 basis-60 items-center gap-3">
          {acc.avatar_url ? (
            // Foto do perfil vinda do CDN da rede (URL temporária; atualizada na renovação do token).
            // eslint-disable-next-line @next/next/no-img-element
            <img src={acc.avatar_url} alt="" width={40} height={40} referrerPolicy="no-referrer" className="size-10 shrink-0 rounded-full border object-cover" />
          ) : (
            <span aria-hidden className="grid size-10 shrink-0 place-items-center rounded-full bg-primary/12 text-sm font-semibold uppercase text-primary-on-tint">
              {acc.display_name.replace(/^@/, "").slice(0, 1)}
            </span>
          )}
          <div className="grid min-w-0 gap-1">
            <p className="flex min-w-0 flex-wrap items-baseline gap-x-1.5">
              <span className="truncate font-medium">{acc.display_name}</span>
              {acc.username && <span className="truncate text-muted-foreground">@{acc.username}</span>}
            </p>
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge variant={acc.platform === "mock" ? "warning" : "outline"}>{PLATFORM_NAME[acc.platform] ?? acc.platform}</Badge>
              {acc.status === "active" && !expired && !acc.paused && acc.platform !== "mock" && (
                <Badge variant="success" dot>
                  Conectada
                </Badge>
              )}
              {expired && acc.status !== "disconnected" && <Badge variant="destructive">Autorização expirada</Badge>}
              {!expired && acc.status === "needs_reauth" && (
                <Badge variant="destructive" dot>
                  Requer reconexão
                </Badge>
              )}
              {acc.status === "disconnected" && <Badge variant="secondary">Desconectada</Badge>}
              {acc.paused && (
                <Badge variant="warning" dot>
                  Publicações pausadas
                </Badge>
              )}
            </div>
          </div>
        </div>
        {canManage && (
          <div className="flex flex-wrap items-center gap-2">
            {acc.provider === "zernio" && zernioEnabled && needsReconnect && <Button size="sm" variant="outline" disabled={pending} onClick={() => run(() => startZernioConnectAction(slug, acc.platform))}>Reconectar</Button>}
            {canReconnect && (
              <Button asChild size="sm">
                <a href={acc.platform === "instagram" ? `/api/oauth/instagram/start?w=${slug}` : `/api/oauth/meta/start?w=${slug}&rerequest=1`}>Reconectar</a>
              </Button>
            )}
            <Button size="sm" variant="outline" disabled={pending} onClick={() => run(() => updateAccountAction(slug, acc.id, { paused: !acc.paused }))}>
              {acc.paused ? "Retomar publicações" : "Pausar publicações"}
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button size="icon-sm" variant="ghost" aria-label={`Mais ações para ${acc.display_name}`} disabled={pending}>
                  <MoreHorizontal />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {acc.platform !== "mock" && acc.status !== "disconnected" && (
                  <DropdownMenuItem
                    onSelect={async () =>
                      (await ask({ title: `Desconectar ${acc.display_name}?`, description: "As credenciais serão apagadas; publicações futuras aguardarão a reconexão.", confirmLabel: "Desconectar", destructive: true })) &&
                      run(() => disconnectAccountAction(slug, acc.id))
                    }
                  >
                    <Unplug /> Desconectar
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem
                  className="text-destructive data-[highlighted]:text-destructive"
                  onSelect={async () =>
                    (await ask({ title: `Remover ${acc.display_name}?`, description: "Publicações futuras desta conta serão canceladas; o histórico é mantido.", confirmLabel: "Remover conta", destructive: true })) &&
                    run(() => deleteAccountAction(slug, acc.id))
                  }
                >
                  <Trash2 /> Remover do workspace
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        )}
      </div>

      {acc.provider === "zernio" && acc.status === "needs_reauth" && (
        <div className="grid gap-1">
          <p className="text-xs text-destructive">Não conseguimos publicar nesta conta. Verifique a conexão da conta.</p>
          <TechDetails>
            <span>A conta é publicada pela Zernio, que pediu reconexão. Reconecte-a no painel da Zernio; o CriaFlow volta a publicar sozinho em até 10 minutos.</span>
          </TechDetails>
        </div>
      )}
      {acc.provider === "native" && acc.platform === "instagram" && acc.token_expires_at && !expired && acc.status === "active" && (
        <p className="text-xs text-muted-foreground">
          Autorização válida até {dateFmt.format(new Date(acc.token_expires_at))} · renovada automaticamente antes de vencer.
        </p>
      )}
      {missing.length > 0 && (
        <p className="text-xs text-destructive">
          Reconecte a conta e aceite as permissões pedidas.
        </p>
      )}

      {canManage && (
        <details className="group text-sm">
          <summary className="w-fit cursor-pointer rounded text-xs font-medium text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            Detalhes e ajustes de publicação
          </summary>
          {missing.length > 0 && <p className="mt-2 text-xs text-muted-foreground">Permissões pendentes: {missing.map((c) => c.capability).join(", ")}</p>}
          <div className="mt-3 flex flex-wrap items-end gap-3">
            <div className="grid gap-1">
              <Label htmlFor={`sp-${acc.id}`} className="text-xs text-muted-foreground">
                Intervalo mínimo entre publicações (min)
              </Label>
              <Input
                id={`sp-${acc.id}`}
                type="number"
                min={0}
                max={1440}
                defaultValue={acc.min_spacing_minutes}
                className="h-9 w-28"
                onBlur={(e) => Number(e.target.value) !== acc.min_spacing_minutes && run(() => updateAccountAction(slug, acc.id, { minSpacing: Number(e.target.value) }))}
              />
            </div>
            {acc.platform === "mock" && (
              <div className="grid gap-1">
                <Label htmlFor={`bh-${acc.id}`} className="text-xs text-muted-foreground">
                  Comportamento
                </Label>
                <NativeSelect
                  id={`bh-${acc.id}`}
                  className="h-9 w-auto"
                  defaultValue={acc.behavior ?? "success"}
                  disabled={pending}
                  onChange={(e) => run(() => updateAccountAction(slug, acc.id, { behavior: e.target.value as MockBehavior }))}
                >
                  {MOCK_BEHAVIORS.map((b) => (
                    <option key={b} value={b}>
                      {MOCK_BEHAVIOR_LABELS[b]}
                    </option>
                  ))}
                </NativeSelect>
              </div>
            )}
          </div>
        </details>
      )}
      {msg && (
        <p role="alert" className="text-xs text-destructive">
          {msg}
        </p>
      )}
    </li>
  );
}
