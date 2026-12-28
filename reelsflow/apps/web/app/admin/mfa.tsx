"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Logo } from "@/components/logo";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { createClient } from "@/lib/supabase/client";

/**
 * Segundo fator (TOTP) exigido para o painel da plataforma. Só é exibido ao próprio administrador:
 * a página decide pela porta no banco. O banco recusa o painel sem sessão aal2 — esta tela apenas eleva a sessão.
 */
type Step = { kind: "loading" } | { kind: "enroll"; factorId: string; qr: string; secret: string } | { kind: "verify"; factorId: string };

export function AdminMfa() {
  const router = useRouter();
  const [step, setStep] = useState<Step>({ kind: "loading" });
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const supabase = createClient();
    (async () => {
      const { data, error: e } = await supabase.auth.mfa.listFactors();
      if (e) return setError("Não foi possível verificar o segundo fator. Recarregue a página.");
      const verified = data.totp[0];
      if (verified) return setStep({ kind: "verify", factorId: verified.id });
      // Cadastros iniciados e não concluídos são descartados antes de começar outro.
      for (const f of data.all.filter((x) => x.factor_type === "totp" && x.status !== "verified")) {
        await supabase.auth.mfa.unenroll({ factorId: f.id });
      }
      const { data: en, error: ee } = await supabase.auth.mfa.enroll({ factorType: "totp", friendlyName: "Zellon AI — supervisão" });
      if (ee || !en) return setError("Não foi possível iniciar o cadastro do segundo fator.");
      setStep({ kind: "enroll", factorId: en.id, qr: en.totp.qr_code, secret: en.totp.secret });
    })();
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (step.kind === "loading") return;
    setBusy(true);
    setError(null);
    const supabase = createClient();
    const verify = () => supabase.auth.mfa.challengeAndVerify({ factorId: step.factorId, code: code.trim() });
    let { error: ve } = await verify();
    // O Supabase Auth exige o mesmo IP no desafio e na verificação; redes móveis/proxies podem trocar de IP
    // entre as duas chamadas. Uma nova tentativa imediata (novo desafio) costuma resolver.
    if (ve?.code === "mfa_ip_address_mismatch") ({ error: ve } = await verify());
    setBusy(false);
    if (ve) {
      setCode("");
      return setError(
        ve.code === "mfa_ip_address_mismatch"
          ? "Sua conexão mudou de endereço durante a confirmação. Tente de novo em uma rede estável."
          : "Código inválido ou expirado. Use o código atual do aplicativo autenticador.",
      );
    }
    router.refresh();
  }

  return (
    <div className="flex min-h-dvh flex-col">
      <header className="flex items-center justify-between px-4 py-4 sm:px-6">
        <Logo href="/w" />
      </header>
      <main className="mx-auto grid w-full max-w-md gap-6 px-4 pb-16 pt-6">
        <Card>
          <CardHeader>
            <CardTitle>Confirmação em duas etapas</CardTitle>
            <CardDescription>
              {step.kind === "enroll"
                ? "O acesso administrativo exige um aplicativo autenticador. Escaneie o código e digite os 6 números gerados."
                : "Digite o código de 6 números do seu aplicativo autenticador."}
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4">
            {step.kind === "loading" && !error && <p className="text-sm text-muted-foreground">Carregando…</p>}
            {step.kind === "enroll" && (
              <div className="grid justify-items-center gap-2">
                {/* eslint-disable-next-line @next/next/no-img-element -- SVG em data URI gerado pelo Supabase Auth */}
                <img src={step.qr} alt="Código QR para o aplicativo autenticador" width={180} height={180} className="rounded-md bg-white p-2" />
                <p className="text-center text-xs text-muted-foreground">
                  Sem câmera? Digite a chave: <code className="select-all break-all">{step.secret}</code>
                </p>
              </div>
            )}
            {step.kind !== "loading" && (
              <form onSubmit={submit} className="grid gap-3">
                <Input
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  pattern="[0-9]{6}"
                  maxLength={6}
                  placeholder="000000"
                  aria-label="Código de 6 números"
                  aria-invalid={!!error}
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
                  autoFocus
                />
                <Button type="submit" disabled={busy || code.length !== 6}>
                  {busy ? "Verificando…" : "Confirmar"}
                </Button>
              </form>
            )}
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
          </CardContent>
        </Card>
      </main>
    </div>
  );
}
