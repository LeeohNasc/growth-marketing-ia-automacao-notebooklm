"use client";
import { useLayoutEffect, useRef } from "react";
import { cn } from "@/lib/utils";

/** Respiro inferior (px) entre o fim do workspace e a borda da janela. Igual ao padding do <main> neste modo. */
const BOTTOM_GAP = 0; // tela cheia: a navegação geral some e o editor vai até a borda

/**
 * Moldura do Studio em modo "workspace": a partir de 768 px ocupa exatamente a altura útil da janela, medida a partir
 * da posição real do topo (barra superior, faixa "Demonstrativo" e o que mais houver acima), em vez de descontar alturas
 * fixas. Antes da hidratação vale o cálculo em CSS (barra superior + respiros), que já é o caso comum.
 * Abaixo de 768 px a altura é livre e a página rola normalmente.
 */
export function StudioFrame({ className, children }: { className?: string; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const mq = window.matchMedia("(min-width: 768px)");
    let raf = 0;
    const measure = () => {
      raf = 0;
      if (!mq.matches) {
        el.style.removeProperty("height");
        return;
      }
      const top = el.getBoundingClientRect().top + window.scrollY;
      // No tablet (768–1023 px) a barra de navegação inferior do app fica fixa por cima: desconta a altura dela.
      const bar = document.querySelector<HTMLElement>("[data-mobile-tabbar]");
      const barH = bar && bar.offsetParent !== null ? bar.getBoundingClientRect().height : 0;
      el.style.height = `calc(100dvh - ${Math.round(top)}px - ${BOTTOM_GAP + Math.round(barH)}px)`;
    };
    const schedule = () => {
      if (!raf) raf = requestAnimationFrame(measure);
    };
    measure();
    // O que fica acima pode mudar de altura (fontes, faixa de aviso, barra quebrando linha).
    const ro = new ResizeObserver(schedule);
    const parent = el.parentElement;
    if (parent) for (const sib of Array.from(parent.parentElement?.children ?? [])) if (sib !== parent) ro.observe(sib);
    window.addEventListener("resize", schedule);
    mq.addEventListener("change", schedule);
    void document.fonts?.ready.then(schedule);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      window.removeEventListener("resize", schedule);
      mq.removeEventListener("change", schedule);
    };
  }, []);
  return (
    <div ref={ref} data-studio-fill data-editor-fullscreen className={cn("md:h-dvh md:min-h-[32rem]", className)}>
      {children}
    </div>
  );
}
