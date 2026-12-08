"use client";
import { useEffect, useRef, useState, useTransition } from "react";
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
};

export function ZernioConnect({ slug, returned, returnError, attempt, externalAccount, accounts, canManage, zernioEnabled, igEnabled, metaEnabled, limit, usage }: {
  slug: string; returned: boolean; returnError: string | null; attempt?: string; externalAccount?: string;
  accounts: Array<{ id: string; platform: string; name: string }>; canManage: boolean; zernioEnabled: boolean;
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
                  <Button variant="outline" size="sm" aria-label={`Conectar ${label}`} disabled={pending} onClick={() => start(async () => {
                    setResult(null);
                    const r = await startZernioConnectAction(slug, key);
                    if (r && !r.ok) setResult(r);
                  })}>Conectar</Button>
                ) : canManage && native ? (
                  <Button asChild variant="outline" size="sm"><a aria-label={`Conectar ${label}`} href={`/api/oauth/${native}/start?w=${encodeURIComponent(slug)}`}>Conectar</a></Button>
                ) : <Badge variant="outline">{available ? "Somente administradores" : "Indisponível"}</Badge>}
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
