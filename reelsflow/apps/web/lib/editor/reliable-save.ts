"use client";
import { useEffect, useRef, useState } from "react";

/**
 * Salvamento confiável dos editores (hoje usado pela Tela Dividida).
 *
 * - Cada alteração é gravada NA HORA como rascunho no navegador (localStorage) e enviada ao servidor após uma pausa
 *   curta. Se a página for recarregada, fechada ou cair antes da confirmação, o rascunho fica e o editor oferece
 *   recuperá-lo na próxima abertura. Não depende de uma requisição no fechamento da página.
 * - "Salvo" só aparece quando o servidor confirmou a gravação da versão MAIS RECENTE (revisão), com exatamente uma
 *   linha afetada. Alterações feitas durante um envio mantêm "Salvando…" até a nova confirmação.
 * - Falhas são repetidas automaticamente (2 s, 4 s, 8 s… até 30 s), ao voltar a conexão e ao esconder a página.
 * - Ao sair com alterações ainda não confirmadas, o navegador pede confirmação.
 */
export type SaveState = "saved" | "pending" | "error";
export type PendingDraft<T> = { v: 1; sid: string; rev: number; at: number; base: string | null; data: T };

const DEBOUNCE_MS = 700;

export function readDraft<T>(key: string): PendingDraft<T> | null {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    const d = JSON.parse(raw) as PendingDraft<T>;
    return d && d.v === 1 && typeof d.rev === "number" && d.data ? d : null;
  } catch {
    return null;
  }
}

export function removeDraft(key: string) {
  try {
    window.localStorage.removeItem(key);
  } catch {
    /* armazenamento indisponível: nada a limpar */
  }
}

function writeDraft<T>(key: string, d: PendingDraft<T>): boolean {
  try {
    window.localStorage.setItem(key, JSON.stringify(d));
    return true;
  } catch {
    return false; // modo privado ou cota cheia: o salvamento no servidor continua normalmente
  }
}

export function useReliableSave<T>({
  storageKey,
  enabled,
  data,
  base,
  save,
}: {
  storageKey: string;
  enabled: boolean;
  /** Estado a persistir. A primeira renderização é o estado vindo do servidor (não é salvo de novo). */
  data: T;
  /** Marca da versão do servidor em que o rascunho se baseia (ex.: updated_at). */
  base: string | null;
  /** Grava no servidor; deve devolver true SOMENTE com confirmação real (sem erro e uma linha afetada). */
  save: (data: T) => Promise<boolean>;
}) {
  const serialized = JSON.stringify(data);
  // Estado exibido é DERIVADO: "Salvo" só quando a última versão confirmada pelo servidor é igual à atual.
  const [confirmed, setConfirmed] = useState(serialized);
  const [failed, setFailed] = useState(false);
  const state: SaveState = failed ? "error" : confirmed === serialized ? "saved" : "pending";
  const [sid] = useState(() => Math.random().toString(36).slice(2));
  const rev = useRef(0);
  const savedRev = useRef(0);
  const latest = useRef(data);
  const inflight = useRef(false);
  const again = useRef(false);
  const failures = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saveRef = useRef(save);
  const firstKey = useRef(serialized);
  const runRef = useRef<() => Promise<void>>(async () => undefined);

  useEffect(() => {
    saveRef.current = save;
  });

  useEffect(() => {
    const unsynced = () => rev.current !== savedRev.current;
    const run = async (): Promise<void> => {
      if (timer.current) clearTimeout(timer.current);
      timer.current = null;
      if (!enabled || !unsynced()) return;
      if (inflight.current) {
        again.current = true;
        return;
      }
      inflight.current = true;
      const sending = rev.current;
      const payload = latest.current;
      let ok = false;
      try {
        ok = await saveRef.current(payload);
      } catch {
        ok = false;
      }
      inflight.current = false;
      if (ok) {
        failures.current = 0;
        savedRev.current = Math.max(savedRev.current, sending);
        setConfirmed(JSON.stringify(payload));
        setFailed(false);
        if (!unsynced()) {
          const d = readDraft<T>(storageKey);
          if (d && d.sid === sid && d.rev <= sending) removeDraft(storageKey);
        } else void runRef.current();
      } else {
        failures.current += 1;
        setFailed(true);
        const wait = Math.min(30_000, 2_000 * 2 ** (failures.current - 1));
        timer.current = setTimeout(() => void runRef.current(), wait);
      }
      if (again.current) {
        again.current = false;
        if (unsynced()) void runRef.current();
      }
    };
    runRef.current = run;
  }, [enabled, sid, storageKey]);

  // Cada alteração: rascunho imediato no navegador + envio após a pausa.
  useEffect(() => {
    latest.current = data;
    if (serialized === firstKey.current && rev.current === 0) return; // estado inicial do servidor
    if (!enabled) return;
    rev.current += 1;
    writeDraft(storageKey, { v: 1, sid, rev: rev.current, at: Date.now(), base, data });
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void runRef.current(), failures.current ? 0 : DEBOUNCE_MS);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reage só a mudanças de conteúdo
  }, [serialized, enabled]);

  useEffect(() => {
    if (!enabled) return;
    const unsynced = () => rev.current !== savedRev.current;
    const now = () => {
      if (unsynced()) void runRef.current();
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden") now();
    };
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (!unsynced()) return;
      now();
      e.preventDefault();
      e.returnValue = "";
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", now);
    window.addEventListener("online", now);
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", now);
      window.removeEventListener("online", now);
      window.removeEventListener("beforeunload", onBeforeUnload);
      // Saindo do editor pela navegação do app: envia o que faltar (a promessa continua após desmontar).
      now();
    };
  }, [enabled]);

  return { state, sid, retryNow: () => void runRef.current() };
}
