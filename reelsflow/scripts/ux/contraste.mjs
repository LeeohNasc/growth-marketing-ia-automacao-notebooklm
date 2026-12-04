// Verifica contraste WCAG 2.2 dos pares de tokens do CriaFlow Signature System. Uso: node scripts/ux/contraste.mjs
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
  // CriaFlow Clean Premium. Valores da especificação; ajustes marcados com (ajuste) quando a especificação reprova AA.
  light: { bg: "#f8fafc", card: "#ffffff", s2: "#f1f5f9", fg: "#111827", muted: "#606f85", primary: "#2563eb", pfg: "#ffffff", ontint: "#1d4ed8", tint: "#eff6ff",
    destr: "#b91c1c", success: "#166534", warning: "#92400e", info: "#075985", pending: "#475569", processing: "#4338ca", ai: "#7c3aed", disabled: "#94a3b8",
    border: "#e2e8f0", input: "#8592a6", ring: "#2563eb", chart1: "#2563eb", chart2: "#0d9488", chart3: "#7c3aed" },
  dark: { bg: "#0b1120", card: "#111827", s2: "#1e293b", fg: "#f8fafc", muted: "#94a3b8", primary: "#3b82f6", pfg: "#0b1120", ontint: "#60a5fa", tint: "#172554",
    destr: "#f87171", success: "#4ade80", warning: "#fbbf24", info: "#38bdf8", pending: "#cbd5e1", processing: "#a5b4fc", ai: "#a78bfa", disabled: "#64748b",
    border: "#334155", input: "#6b7a90", ring: "#60a5fa", chart1: "#3b82f6", chart2: "#2dd4bf", chart3: "#a78bfa" },
};
const checks = [
  ["fg", "bg", 4.5], ["fg", "card", 4.5], ["muted", "bg", 4.5], ["muted", "card", 4.5], ["muted", "s2", 4.5],
  ["pfg", "primary", 4.5], ["primary", "card", 4.5], ["primary", "bg", 4.5], ["ontint", "card", 4.5],
  ["ontint", "tint", 4.5], ["pending", "card", 4.5], ["processing", "card", 4.5], ["ai", "card", 4.5], ["ai", "s2", 4.5], ["primary", "s2", 3],
  ["destr", "card", 4.5], ["success", "card", 4.5], ["warning", "card", 4.5], ["info", "card", 4.5], 
  ["ring", "bg", 3], ["ring", "card", 3], ["input", "card", 3], ["muted", "tint", 4.5], ["chart1", "card", 3], ["chart2", "card", 3], ["chart3", "card", 3],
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
