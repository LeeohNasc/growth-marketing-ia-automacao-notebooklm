"use client";
import { useEffect, useRef, useState, useTransition, type ReactNode } from "react";
import { Camera, Music2, Play } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Alert } from "@/components/ui/alert";
import { finalizeZernioConnectAction, startZernioConnectAction } from "./actions";

const PLATFORMS = [
  { key: "instagram", label: "Instagram", about: "Contas profissionais e de criadores.", icon: Camera, color: "bg-gradient-to-br from-purple-700 via-pink-600 to-amber-500" },
  { key: "facebook", label: "Facebook", about: "Páginas comerciais.", icon: null, color: "bg-blue-700" },
  { key: "tiktok", label: "TikTok", about: "Vídeos e conteúdo vertical.", icon: Music2, color: "bg-zinc-950 ring-1 ring-inset ring-cyan-400/50" },
  { key: "youtube", label: "YouTube", about: "Canais e Shorts.", icon: Play, color: "bg-red-700" },
] as const;

/** Mensagens fixas para os erros devolvidos pela volta do OAuth (nunca repete o texto vindo da URL). */
const RETURN_ERRORS: Record<string, string> = {
  access_denied: "A autorização foi cancelada na rede social.",
  user_cancelled: "A autorização foi cancelada na rede social.",
  cancelled: "A autorização foi cancelada na rede social.",
};

/** Por que nenhuma rede pode ser conectada agora (texto para quem administra o workspace; sem detalhes internos). */
const UNAVAILABLE: Record<string, string> = {
  off: "A conexão de redes sociais ainda não foi liberada neste ambiente. Nenhuma conta pode ser conectada por enquanto. Para testar campanhas e a fila, use uma conta simulada.",
  unconfigured: "A conexão de redes sociais está em configuração neste ambiente. Nenhuma conta pode ser conectada por enquanto.",
  unreachable: "O serviço de conexão não respondeu agora. Atualize a página em instantes para tentar de novo.",
};

/**
 * Leva até a lista de redes com efeito visível: rola, põe o foco na seção (leitor de tela anuncia o título) e
 * destaca a borda por um instante. Sem JavaScript, o link "#redes-sociais" continua funcionando.
 */
export function GoToNetworks({ children, variant, className }: { children: ReactNode; variant?: "outline"; className?: string }) {
  return (
    <Button asChild variant={variant} className={className}>
      <a href="#redes-sociais" onClick={(e) => {
        const el = document.getElementById("redes-sociais");
        if (!el) return;
        e.preventDefault();
        const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
        el.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
        el.setAttribute("data-destaque", "");
        window.setTimeout(() => el.removeAttribute("data-destaque"), 1600);
        // Foco no primeiro "Conectar" disponível; sem nenhum, na própria seção (lê o aviso de indisponibilidade).
        (el.querySelector<HTMLElement>("[data-conectar]") ?? el).focus({ preventScroll: true });
      }}>{children}</a>
    </Button>
  );
}

export function ZernioConnect({ slug, returned, returnError, attempt, externalAccount, accounts, canManage, zernioEnabled, zernioStatus, igEnabled, metaEnabled, limit, usage }: {
  slug: string; returned: boolean; returnError: string | null; attempt?: string; externalAccount?: string;
  accounts: Array<{ id: string; platform: string; name: string }>; canManage: boolean; zernioEnabled: boolean; zernioStatus: string;
  igEnabled: boolean; metaEnabled: boolean; limit: number | null; usage: Record<string, number>;
}) {
  const [pending, start] = useTransition();
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);
  const done = useRef<string | null>(null);

  useEffect(() => {
    if (!returned || !attempt || done.current === attempt) return;
    done.current = attempt;
    start(async () => {
      const result = await finalizeZernioConnectAction(slug, attempt, externalAccount, Boolean(returnError));
      if (!returnError) setResult(result);
    });
  }, [returned, returnError, slug, attempt, externalAccount]);

  return (
    <div className="grid gap-3">
      {returnError && <Alert variant="destructive">{RETURN_ERRORS[returnError] ?? "A rede social não concluiu a autorização. Tente de novo."}</Alert>}
      {returned && !returnError && pending && (
        <p className="text-sm text-muted-foreground" role="status">
          Confirmando a conexão…
        </p>
      )}
      {returned && !attempt && !returnError && <Alert variant="destructive">Inicie uma nova tentativa para conectar esta conta.</Alert>}
      {result && <Alert variant={result.ok ? "success" : "destructive"}>{result.message}</Alert>}
      {canManage && !zernioEnabled && !igEnabled && !metaEnabled && <Alert>{UNAVAILABLE[zernioStatus] ?? UNAVAILABLE.off}</Alert>}
      <ul className="grid gap-3 lg:grid-cols-2">
        {PLATFORMS.map(({ key, label, about, icon: Icon, color }) => {
          const native = key === "instagram" && igEnabled ? "instagram" : key === "facebook" && metaEnabled ? "meta" : null;
          const available = zernioEnabled || native;
          return (
            <li key={key} className="flex flex-wrap items-center gap-3 rounded-xl border bg-card p-4 sm:gap-4 sm:p-5">
              <span className={`grid size-11 shrink-0 place-items-center rounded-xl text-white ${color}`}>{Icon ? <Icon aria-hidden="true" size={23} /> : <span aria-hidden="true" className="text-3xl font-black leading-none">f</span>}</span>
              <div className="min-w-0 flex-1 basis-36">
                <h3 className="font-semibold">{label}</h3>
                <p className="text-sm text-muted-foreground">{about}</p>
                {limit !== null && <p className="mt-1 text-xs text-muted-foreground">{usage[key] ?? 0} de {limit} contas no plano</p>}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {canManage && zernioEnabled ? (
                  <Button data-conectar="" variant="outline" size="sm" aria-label={`Conectar ${label}`} disabled={pending} onClick={() => start(async () => {
                    setResult(null);
                    const r = await startZernioConnectAction(slug, key);
                    if (r && !r.ok) setResult(r);
                  })}>Conectar</Button>
                ) : canManage && native ? (
                  <Button asChild variant="outline" size="sm"><a data-conectar="" aria-label={`Conectar ${label}`} href={`/api/oauth/${native}/start?w=${encodeURIComponent(slug)}`}>Conectar</a></Button>
                ) : <Badge variant="outline">{available || !canManage ? "Somente administradores" : "Indisponível neste ambiente"}</Badge>}
              </div>
              {native && !zernioEnabled && <p className="basis-full text-xs text-muted-foreground">A autorização depende da liberação da Meta para a sua conta.</p>}
            </li>
          );
        })}
      </ul>
      {canManage && zernioEnabled && accounts.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {accounts.map(account => (
            <Button key={account.id} variant="outline" size="sm" disabled={pending} onClick={() =>
              start(async () => setResult(await startZernioConnectAction(slug, account.platform, account.id)))
            }>
              Reconectar {account.name}
            </Button>
          ))}
        </div>
      )}
    </div>
  );
}
