"use client";
import { useCallback, useEffect, useRef, useState, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Camera, Music2, Play } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Alert } from "@/components/ui/alert";
import { endZernioConnectAction, finalizeZernioConnectAction, startZernioConnectAction } from "./actions";

const PLATFORMS = [
  { key: "instagram", label: "Instagram", about: "Contas profissionais e de criadores.", icon: Camera, color: "bg-gradient-to-br from-purple-700 via-pink-600 to-amber-500" },
  { key: "facebook", label: "Facebook", about: "Páginas comerciais.", icon: null, color: "bg-blue-700" },
  { key: "tiktok", label: "TikTok", about: "Vídeos e conteúdo vertical.", icon: Music2, color: "bg-zinc-950 ring-1 ring-inset ring-cyan-400/50" },
  { key: "youtube", label: "YouTube", about: "Canais e Shorts.", icon: Play, color: "bg-red-700" },
] as const;

/** Mensagens fixas para os erros devolvidos pela volta do OAuth (nunca repete o texto vindo da URL). */
const RETURN_ERRORS: Record<string, string> = {
  access_denied: "Conexão cancelada.",
  user_cancelled: "Conexão cancelada.",
  cancelled: "Conexão cancelada.",
};

type Outcome = { ok: boolean; message: string; canceled?: boolean };
const WINDOW = "zellon-conexao";
const CHANNEL = "zellon-conexao";
/** Tentativa aberta por redirecionamento nesta aba (para reconhecer a volta sem concluir, ex.: botão Voltar). */
const PENDING_KEY = "zellon:conexao-pendente";

/**
 * Conexão pela Zernio sem nunca prender o usuário:
 * - abre a autorização numa janela própria; se o navegador bloquear, segue na mesma aba;
 * - a janela de autorização conclui sozinha na volta e avisa esta aba pelo BroadcastChannel (não depende de
 *   `window.opener`, que alguns provedores cortam);
 * - janela fechada sem concluir: libera a tela e avisa o servidor ("abandoned"); se o aviso de fechamento for
 *   falso (alguns provedores fazem a janela parecer fechada), o retorno legítimo ainda conclui;
 * - clicar em outra rede ou na mesma de novo substitui a tentativa anterior (no servidor também).
 */
export function useZernioConnect(slug: string) {
  const router = useRouter();
  const [connecting, setConnecting] = useState<string | null>(null);
  const [result, setResult] = useState<Outcome | null>(null);
  const current = useRef<{ attempt: string; win: Window } | null>(null);
  const watch = useRef<number | null>(null);
  const seq = useRef(0);

  const stopWatch = () => {
    if (watch.current !== null) window.clearInterval(watch.current);
    watch.current = null;
  };

  // Resultado vindo da janela de autorização (mesma origem).
  useEffect(() => {
    if (typeof BroadcastChannel === "undefined") return;
    const ch = new BroadcastChannel(CHANNEL);
    ch.onmessage = (e: MessageEvent<{ attempt?: string; ok?: boolean; message?: string; canceled?: boolean }>) => {
      const d = e.data;
      if (!d || typeof d.attempt !== "string" || typeof d.message !== "string") return;
      if (current.current?.attempt === d.attempt) {
        stopWatch();
        current.current = null;
        setConnecting(null);
      }
      // Sucesso de qualquer tentativa desta sessão atualiza a lista (ex.: concluída depois de um falso fechamento).
      if (d.ok) router.refresh();
      setResult({ ok: Boolean(d.ok), message: d.message, canceled: d.canceled });
    };
    return () => ch.close();
  }, [router]);

  // Volta por redirecionamento sem concluir (Voltar do navegador, inclusive do cache de páginas).
  useEffect(() => {
    const onShow = () => {
      const pending = sessionStorage.getItem(PENDING_KEY);
      if (!pending || new URLSearchParams(location.search).get("zernio") === "retorno") return;
      sessionStorage.removeItem(PENDING_KEY);
      setConnecting(null);
      setResult({ ok: false, canceled: true, message: "Conexão cancelada." });
      void endZernioConnectAction(slug, pending, "abandoned");
    };
    onShow();
    window.addEventListener("pageshow", onShow);
    return () => window.removeEventListener("pageshow", onShow);
  }, [slug]);

  useEffect(() => () => stopWatch(), []);

  const connect = useCallback(async (platform: string, reconnectId?: string) => {
    const mine = ++seq.current;
    setResult(null);
    setConnecting(reconnectId ?? platform);
    stopWatch();
    // A janela é aberta já no clique (bloqueadores só permitem assim) e reaproveitada se ainda estiver aberta.
    let win: Window | null = null;
    try {
      win = window.open("", WINDOW, "popup=yes,width=520,height=720");
    } catch {
      win = null;
    }
    const previous = current.current;
    current.current = null;
    if (previous) void endZernioConnectAction(slug, previous.attempt, "canceled"); // a janela vai para outra tentativa
    try {
      if (win) {
        win.document.title = "Conectando…";
        win.document.body.innerHTML = '<p style="font:16px system-ui,sans-serif;padding:32px;color:#444">Conectando…</p>';
      }
    } catch { /* janela de outra origem: será redirecionada abaixo */ }
    // Sempre pede o link de volta (sem redirecionar no servidor); a navegação é decidida aqui.
    const r = await startZernioConnectAction(slug, platform, reconnectId, "popup").catch(() => null);
    if (mine !== seq.current) return; // outro clique veio depois
    if (!r || !r.ok || !("authUrl" in r)) {
      try { win?.close(); } catch { /* sem acesso */ }
      setConnecting(null);
      setResult({ ok: false, message: r && !r.ok ? r.message : "Não foi possível conectar. Tente novamente." });
      return;
    }
    if (!win || win.closed) {
      // Bloqueada ou fechada no meio do caminho: segue na própria aba.
      sessionStorage.setItem(PENDING_KEY, r.attempt);
      window.location.assign(r.authUrl);
      return;
    }
    win.location.href = r.authUrl;
    win.focus();
    current.current = { attempt: r.attempt, win };
    const attempt = r.attempt;
    let closedSince = 0;
    watch.current = window.setInterval(() => {
      const c = current.current;
      if (!c || c.attempt !== attempt) return stopWatch();
      let closed = false;
      try { closed = c.win.closed; } catch { closed = false; }
      if (!closed) { closedSince = 0; return; }
      // Fechada: espera um instante pelo aviso de sucesso e só considera abandono com esta aba em uso.
      closedSince ||= Date.now();
      if (Date.now() - closedSince < 1200 || !document.hasFocus()) return;
      stopWatch();
      current.current = null;
      setConnecting(null);
      setResult({ ok: false, canceled: true, message: "Conexão cancelada." });
      void endZernioConnectAction(slug, attempt, "abandoned");
    }, 400);
  }, [slug]);

  return { connect, connecting, result, setResult };
}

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
  const { connect, connecting, result, setResult } = useZernioConnect(slug);
  const done = useRef<string | null>(null);

  // Volta da autorização (nesta aba ou na janela de autorização): conclui e, na janela, avisa a aba original.
  useEffect(() => {
    if (!returned || !attempt || done.current === attempt) return;
    done.current = attempt;
    sessionStorage.removeItem(PENDING_KEY);
    const inPopup = window.name === WINDOW;
    start(async () => {
      const r = await finalizeZernioConnectAction(slug, attempt, externalAccount, Boolean(returnError))
        .catch(() => ({ ok: false, message: "Não foi possível conectar. Tente novamente." }) as Outcome);
      if (!returnError) setResult(r);
      if (inPopup && typeof BroadcastChannel !== "undefined") {
        const ch = new BroadcastChannel(CHANNEL);
        ch.postMessage({ attempt, ok: r.ok, message: r.message, canceled: r.canceled });
        ch.close();
        window.setTimeout(() => window.close(), r.ok ? 900 : 1600);
      }
    });
  }, [returned, returnError, slug, attempt, externalAccount, setResult]);

  return (
    <div className="grid gap-3">
      {returnError && !result && <Alert>{RETURN_ERRORS[returnError] ?? "Não foi possível conectar. Tente novamente."}</Alert>}
      {((returned && !returnError && pending) || connecting) && (
        <p className="text-sm text-muted-foreground" role="status">
          Conectando…
        </p>
      )}
      {returned && !attempt && !returnError && <Alert variant="destructive">Não foi possível conectar. Tente novamente.</Alert>}
      {result && <Alert variant={result.ok ? "success" : result.canceled ? undefined : "destructive"}>{result.message}</Alert>}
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
                  <Button data-conectar="" variant="outline" size="sm" aria-label={`Conectar ${label}`} aria-busy={connecting === key}
                    onClick={() => void connect(key)}>{connecting === key ? "Conectando…" : "Conectar"}</Button>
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
            <Button key={account.id} variant="outline" size="sm" aria-busy={connecting === account.id} onClick={() => void connect(account.platform, account.id)}>
              {connecting === account.id ? "Conectando…" : `Reconectar ${account.name}`}
            </Button>
          ))}
        </div>
      )}
    </div>
  );
}
