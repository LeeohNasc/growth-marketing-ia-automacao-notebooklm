"use client";
import { useEffect, useRef, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { Alert } from "@/components/ui/alert";
import { finalizeZernioConnectAction, startZernioConnectAction } from "./actions";

const PLATFORMS = [
  ["instagram", "Instagram"],
  ["facebook", "Facebook"],
  ["tiktok", "TikTok"],
  ["youtube", "YouTube"],
] as const;

/** Mensagens fixas para os erros devolvidos pela volta do OAuth (nunca repete o texto vindo da URL). */
const RETURN_ERRORS: Record<string, string> = {
  access_denied: "A autorização foi cancelada na rede social.",
};

export function ZernioConnect({ slug, returned, returnError, attempt, externalAccount, accounts }: {
  slug: string; returned: boolean; returnError: string | null; attempt?: string; externalAccount?: string;
  accounts: Array<{ id: string; platform: string; name: string }>;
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
      <div className="flex flex-wrap gap-2">
        {PLATFORMS.map(([key, label]) => (
          <Button
            key={key}
            variant="outline"
            disabled={pending}
            onClick={() =>
              start(async () => {
                const r = await startZernioConnectAction(slug, key);
                if (r && !r.ok) setResult(r);
              })
            }
          >
            Conectar {label}
          </Button>
        ))}
        {accounts.map(account => (
          <Button key={account.id} variant="outline" disabled={pending} onClick={() =>
            start(async () => setResult(await startZernioConnectAction(slug, account.platform, account.id)))
          }>
            Reconectar {account.name}
          </Button>
        ))}
      </div>
    </div>
  );
}
