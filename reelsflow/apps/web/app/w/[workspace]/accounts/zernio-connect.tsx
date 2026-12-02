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

export function ZernioConnect({ slug, returned, returnError }: { slug: string; returned: boolean; returnError: string | null }) {
  const [pending, start] = useTransition();
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);
  const done = useRef(false);

  useEffect(() => {
    if (!returned || returnError || done.current) return;
    done.current = true;
    start(async () => setResult(await finalizeZernioConnectAction(slug)));
  }, [returned, returnError, slug]);

  return (
    <div className="grid gap-3">
      {returnError && <Alert variant="destructive">{RETURN_ERRORS[returnError] ?? "A rede social não concluiu a autorização. Tente de novo."}</Alert>}
      {returned && !returnError && pending && (
        <p className="text-sm text-muted-foreground" role="status">
          Confirmando a conexão…
        </p>
      )}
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
      </div>
    </div>
  );
}
