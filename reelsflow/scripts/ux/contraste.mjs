// Verifica contraste WCAG 2.2 dos pares de tokens do Zellon AI (identidade das referências). Uso: node scripts/ux/contraste.mjs
const L = (hex) => {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
    .map((c) => c / 255)
    .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
    .reduce((a, c, i) => a + c * [0.2126, 0.7152, 0.0722][i], 0);
};
export const ratio = (a, b) => {
  const [x, y] = [L(a), L(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};
const T = {
  // Zellon AI — identidade das referências (roxo, barra lateral azul-marinho). Valores de apps/web/app/globals.css.
  light: { bg: "#f7f6fd", card: "#ffffff", s2: "#f1f0fa", fg: "#12131f", muted: "#5d6075", primary: "#5419d8", pfg: "#ffffff", ontint: "#4a1fb8", tint: "#ede9fe",
    destr: "#b91c1c", success: "#166534", warning: "#92400e", info: "#075985", pending: "#4b4f66", processing: "#4338ca", ai: "#7c3aed", disabled: "#9a9cb0",
    border: "#e8e7f3", input: "#8b8da6", ring: "#5419d8", chart1: "#6d3be6", chart2: "#4f3fea", chart3: "#6f8cf2",
    tintV: "#edeafe", tintVfg: "#5b3fd0", tintB: "#edf2fe", tintBfg: "#3f63d6", tintP: "#faeafa", tintPfg: "#b0218a",
    sb: "#11152c", sbfg: "#ffffff", sbmuted: "#b4b8cf", sbactive: "#39357d", sbcard: "#222946" },
  dark: { bg: "#0d1023", card: "#151a31", s2: "#1c2140", fg: "#f4f3fb", muted: "#a3a7c2", primary: "#8f72ff", pfg: "#0d1023", ontint: "#c4b5fd", tint: "#2a2160",
    destr: "#f87171", success: "#4ade80", warning: "#fbbf24", info: "#38bdf8", pending: "#cfd2e3", processing: "#a5b4fc", ai: "#b39dff", disabled: "#6b6f8a",
    border: "#2a3052", input: "#737896", ring: "#a28bff", chart1: "#a084ff", chart2: "#7b6cff", chart3: "#8fb0ff",
    tintV: "#2a2160", tintVfg: "#c4b5fd", tintB: "#1b2a5a", tintBfg: "#a9c0ff", tintP: "#4a1a45", tintPfg: "#f5a6e3",
    sb: "#0a0d1d", sbfg: "#ffffff", sbmuted: "#b4b8cf", sbactive: "#39357d", sbcard: "#1a1f3a" },
};
const checks = [
  ["fg", "bg", 4.5], ["fg", "card", 4.5], ["muted", "bg", 4.5], ["muted", "card", 4.5], ["muted", "s2", 4.5],
  ["pfg", "primary", 4.5], ["primary", "card", 4.5], ["primary", "bg", 4.5], ["ontint", "card", 4.5],
  ["ontint", "tint", 4.5], ["pending", "card", 4.5], ["processing", "card", 4.5], ["ai", "card", 4.5], ["ai", "s2", 4.5], ["primary", "s2", 3],
  ["destr", "card", 4.5], ["success", "card", 4.5], ["warning", "card", 4.5], ["info", "card", 4.5], 
  ["ring", "bg", 3], ["ring", "card", 3], ["input", "card", 3], ["muted", "tint", 4.5], ["chart1", "card", 3], ["chart2", "card", 3], ["chart3", "card", 3],
  ["tintVfg", "tintV", 3], ["tintBfg", "tintB", 3], ["tintPfg", "tintP", 3], // ícones dos indicadores (não-texto, 3:1)
  ["sbfg", "sb", 4.5], ["sbmuted", "sb", 4.5], ["sbfg", "sbactive", 4.5], ["sbfg", "sbcard", 4.5], ["sbmuted", "sbcard", 4.5],
];
// Selos e alertas: texto da cor sobre o próprio fundo tingido (12% sobre o fundo da página).
const mix = (c, p, base) => "#" + [1, 3, 5].map((i) => Math.round(parseInt(c.slice(i, i + 2), 16) * p + parseInt(base.slice(i, i + 2), 16) * (1 - p)).toString(16).padStart(2, "0")).join("");
for (const v of Object.values(T)) for (const k of ["destr", "success", "warning", "info", "processing"]) v[k + "Tint"] = mix(v[k], 0.12, v.bg);
for (const k of ["destr", "success", "warning", "info", "processing"]) checks.push([k, k + "Tint", 4.5]);
let fail = 0;
for (const [t, v] of Object.entries(T)) {
  for (const [a, b, min] of checks) {
    const r = ratio(v[a], v[b]);
    const ok = r >= min;
    if (!ok) fail++;
    console.log(`${ok ? "ok " : "FALHA"} ${t.padEnd(5)} ${a}/${b} ${r.toFixed(2)} (mín ${min})`);
  }
}
process.exitCode = fail ? 1 : 0;
