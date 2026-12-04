"use client";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { cn } from "@/lib/utils";

export type Series = {
  key: string;
  label: string;
  color: string;
  values: (number | null)[];
};

const PAD = { l: 56, r: 12, t: 12, b: 30 };

const compact = new Intl.NumberFormat("pt-BR", {
  notation: "compact",
  maximumFractionDigits: 1,
});
const full = new Intl.NumberFormat("pt-BR");

/** Teto "redondo" do eixo (ex.: 87 mil → 100 mil) e 4 divisões. */
function niceMax(v: number): number {
  if (v <= 0) return 4;
  const p = 10 ** Math.floor(Math.log10(v));
  const n = v / p;
  const step = n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10;
  return step * p;
}

/** Curva monotônica (Fritsch–Carlson): suave sem criar picos que não existem nos dados. */
function smoothPath(pts: [number, number][]): string {
  if (pts.length === 0) return "";
  if (pts.length === 1) return `M${pts[0]![0]},${pts[0]![1]}`;
  const n = pts.length;
  const dx = pts.slice(1).map((p, i) => p[0] - pts[i]![0]);
  const s = pts.slice(1).map((p, i) => (p[1] - pts[i]![1]) / dx[i]!);
  const m = pts.map((_, i) =>
    i === 0
      ? s[0]!
      : i === n - 1
        ? s[n - 2]!
        : s[i - 1]! * s[i]! <= 0
          ? 0
          : (s[i - 1]! + s[i]!) / 2,
  );
  for (let i = 0; i < n - 1; i++) {
    if (s[i] === 0) {
      m[i] = 0;
      m[i + 1] = 0;
      continue;
    }
    const a = m[i]! / s[i]!;
    const b = m[i + 1]! / s[i]!;
    const h = a * a + b * b;
    if (h > 9) {
      const t = 3 / Math.sqrt(h);
      m[i] = t * a * s[i]!;
      m[i + 1] = t * b * s[i]!;
    }
  }
  let d = `M${pts[0]![0]},${pts[0]![1]}`;
  for (let i = 0; i < n - 1; i++) {
    const [x0, y0] = pts[i]!;
    const [x1, y1] = pts[i + 1]!;
    const h = dx[i]! / 3;
    d += ` C${x0 + h},${y0 + m[i]! * h} ${x1 - h},${y1 - m[i + 1]! * h} ${x1},${y1}`;
  }
  return d;
}

/**
 * Linhas suaves com área preenchida (referência 04). Dias sem dado (null) interrompem a linha em vez de virar zero.
 * Dica no dia sob o ponteiro ou no foco do teclado (setas); tabela equivalente para leitores de tela.
 */
export function PerfChart({
  labels,
  fullLabels,
  series,
  caption,
}: {
  labels: string[];
  fullLabels: string[];
  series: Series[];
  caption: string;
}) {
  const uid = useId().replace(/:/g, "");
  const [hover, setHover] = useState<number | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  // Coordenadas em pixels reais: o texto dos eixos fica com 12 px em qualquer largura (sem encolher com o viewBox).
  const [W, setW] = useState(720);
  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(240, Math.round(e!.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const H = W < 480 ? 180 : 210;
  const n = labels.length;
  const max = niceMax(
    Math.max(
      0,
      ...series.flatMap((s) => s.values.filter((v): v is number => v !== null)),
    ),
  );
  const x = (i: number) =>
    PAD.l + (n <= 1 ? 0 : (i * (W - PAD.l - PAD.r)) / (n - 1));
  const y = (v: number) => PAD.t + (H - PAD.t - PAD.b) * (1 - v / max);
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => f * max);
  const labelEvery = Math.max(1, Math.ceil(n / Math.max(3, Math.floor(W / 80))));

  const paths = useMemo(
    () =>
      series.map((s) => {
        // Segmentos contínuos (null quebra a linha).
        const segs: [number, number][][] = [];
        let cur: [number, number][] = [];
        s.values.forEach((v, i) => {
          if (v === null) {
            if (cur.length) segs.push(cur);
            cur = [];
          } else cur.push([x(i), y(v)]);
        });
        if (cur.length) segs.push(cur);
        return {
          key: s.key,
          line: segs.map(smoothPath).join(" "),
          area: segs
            .filter((g) => g.length > 1)
            .map(
              (g) =>
                `${smoothPath(g)} L${g.at(-1)![0]},${y(0)} L${g[0]![0]},${y(0)} Z`,
            )
            .join(" "),
        };
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [series, max, n, W, H],
  );

  const pick = (clientX: number) => {
    const r = svgRef.current?.getBoundingClientRect();
    if (!r || n === 0) return;
    const px = ((clientX - r.left) / r.width) * W;
    const i = Math.round(((px - PAD.l) / (W - PAD.l - PAD.r)) * (n - 1));
    setHover(Math.min(n - 1, Math.max(0, i)));
  };
  const tipLeft = hover === null ? 0 : (x(hover) / W) * 100;

  return (
    <figure className="relative m-0">
      <ul
        className="mb-4 flex flex-wrap items-center gap-x-6 gap-y-1 text-sm text-muted-foreground"
        aria-hidden
      >
        {series.map((s) => (
          <li key={s.key} className="flex items-center gap-2">
            <span
              className="size-3 rounded-full"
              style={{ background: s.color }}
            />{" "}
            {s.label}
          </li>
        ))}
      </ul>
      <div ref={boxRef} className="relative">
        <svg
          ref={svgRef}
          viewBox={`0 0 ${W} ${H}`}
          className="block h-auto w-full touch-pan-y overflow-visible focus-visible:outline-none"
          role="img"
          aria-label={caption}
          tabIndex={0}
          onPointerMove={(e) => pick(e.clientX)}
          onPointerLeave={() => setHover(null)}
          onFocus={() => setHover((h) => h ?? n - 1)}
          onBlur={() => setHover(null)}
          onKeyDown={(e) => {
            if (e.key === "ArrowLeft")
              setHover((h) => Math.max(0, (h ?? n - 1) - 1));
            if (e.key === "ArrowRight")
              setHover((h) => Math.min(n - 1, (h ?? 0) + 1));
          }}
        >
          <defs>
            {series.map((s) => (
              <linearGradient
                key={s.key}
                id={`${uid}-${s.key}`}
                x1="0"
                y1="0"
                x2="0"
                y2="1"
              >
                <stop
                  offset="0"
                  style={{ stopColor: s.color, stopOpacity: 0.22 }}
                />
                <stop
                  offset="1"
                  style={{ stopColor: s.color, stopOpacity: 0.02 }}
                />
              </linearGradient>
            ))}
          </defs>
          {ticks.map((t) => (
            <g key={t}>
              <line
                x1={PAD.l}
                x2={W - PAD.r}
                y1={y(t)}
                y2={y(t)}
                className="stroke-border"
                strokeWidth="1"
              />
              <text
                x={PAD.l - 10}
                y={y(t)}
                dy="0.32em"
                textAnchor="end"
                className="fill-muted-foreground text-[12px]"
              >
                {t === 0 ? "0" : compact.format(t)}
              </text>
            </g>
          ))}
          {labels.map((l, i) =>
            i % labelEvery === 0 || i === n - 1 ? (
              <text
                key={i}
                x={x(i)}
                y={H - 8}
                textAnchor="middle"
                className="fill-muted-foreground text-[12px]"
              >
                {l}
              </text>
            ) : null,
          )}
          {paths.map((p) => (
            <path
              key={`a-${p.key}`}
              d={p.area}
              fill={`url(#${uid}-${p.key})`}
            />
          ))}
          {paths.map((p, i) => (
            <path
              key={`l-${p.key}`}
              d={p.line}
              fill="none"
              style={{ stroke: series[i]!.color }}
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          ))}
          {hover !== null && (
            <g>
              <line
                x1={x(hover)}
                x2={x(hover)}
                y1={PAD.t}
                y2={y(0)}
                className="stroke-border-strong"
                strokeDasharray="4 4"
              />
              {series.map((s) =>
                s.values[hover] === null ? null : (
                  <circle
                    key={s.key}
                    cx={x(hover)}
                    cy={y(s.values[hover]!)}
                    r="5.5"
                    style={{ fill: s.color }}
                    className="stroke-card"
                    strokeWidth="2.5"
                  />
                ),
              )}
            </g>
          )}
        </svg>
        {hover !== null && (
          <div
            aria-hidden
            className={cn(
              "pointer-events-none absolute top-0 z-10 min-w-36 rounded-xl border bg-popover px-3 py-2 text-sm shadow-md",
              tipLeft > 60 ? "-translate-x-[calc(100%+12px)]" : "translate-x-3",
            )}
            style={{ left: `${tipLeft}%` }}
          >
            <p className="font-medium">{fullLabels[hover]}</p>
            {series.map((s) => (
              <p
                key={s.key}
                className="flex items-center justify-between gap-4 text-muted-foreground"
              >
                <span className="flex items-center gap-1.5">
                  <span
                    className="size-2 rounded-full"
                    style={{ background: s.color }}
                  />{" "}
                  {s.label}
                </span>
                <span className="text-tech font-medium text-foreground">
                  {s.values[hover] === null
                    ? "—"
                    : full.format(s.values[hover]!)}
                </span>
              </p>
            ))}
          </div>
        )}
      </div>
      <div className="sr-only">
        <table>
          <caption>{caption}</caption>
          <thead>
            <tr>
              <th scope="col">Dia</th>
              {series.map((s) => (
                <th key={s.key} scope="col">
                  {s.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {fullLabels.map((l, i) => (
              <tr key={l}>
                <th scope="row">{l}</th>
                {series.map((s) => (
                  <td key={s.key}>
                    {s.values[i] === null
                      ? "sem dado"
                      : full.format(s.values[i]!)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </figure>
  );
}
