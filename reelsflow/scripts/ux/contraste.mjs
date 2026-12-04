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
  light: { bg: "#f5f3ef", card: "#fdfcfa", s2: "#eeebe5", fg: "#0b0e14", muted: "#555b67", primary: "#4257c4", pfg: "#ffffff", ontint: "#3a4db0", destr: "#b42318", success: "#17663a", warning: "#8a4b0b", info: "#1f5fbf", champ: "#7a6450", border: "#cfcac1", ring: "#4257c4", chart1: "#4257c4", chart2: "#0f7f68", chart3: "#9c7f5f" },
  dark: { bg: "#0b0e14", card: "#11151d", s2: "#0e1218", fg: "#e8e5df", muted: "#9aa0ac", primary: "#8295e8", pfg: "#0b0e14", ontint: "#97a7f0", destr: "#f07167", success: "#5cc794", warning: "#e5b45a", info: "#7fb2f2", champ: "#b7a18a", border: "#2a3140", ring: "#a3b1f2", chart1: "#8295e8", chart2: "#3fbf9f", chart3: "#c7ae92" },
};
const checks = [
  ["fg", "bg", 4.5], ["fg", "card", 4.5], ["muted", "bg", 4.5], ["muted", "card", 4.5], ["muted", "s2", 4.5],
  ["pfg", "primary", 4.5], ["primary", "card", 4.5], ["primary", "bg", 4.5], ["ontint", "card", 4.5],
  ["destr", "card", 4.5], ["success", "card", 4.5], ["warning", "card", 4.5], ["info", "card", 4.5], ["champ", "card", 4.5],
  ["ring", "bg", 3], ["ring", "card", 3], ["border", "card", 1.4], ["chart1", "card", 3], ["chart2", "card", 3], ["chart3", "card", 3],
];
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
