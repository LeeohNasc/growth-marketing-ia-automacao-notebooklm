// Tour visual de UX: abre cada rota do app (ambiente local de scripts/ux/ambiente-ux.sh), tira capturas e verifica
// rolagem horizontal, erros de JavaScript e violações do axe (WCAG 2.2 AA).
// uso: node scripts/ux/tour.cjs <pasta-saida> [larguras=1440,390] [temas=light,dark] [filtro-de-rota]
// Variáveis: APP, UX_EMAIL, UX_EMAIL_VAZIO, UX_SENHA (do arquivo env do ambiente), AXE_FILE, STUDIO_ID, STUDIO_ERRO_ID (opcionais).
const { chromium } = require("@playwright/test");
const fs = require("fs");
const path = require("path");
const [out = "ux-capturas", widthsArg = "1440,390", themesArg = "light,dark", filtro = ""] = process.argv.slice(2);
const { APP, UX_EMAIL, UX_EMAIL_VAZIO, UX_SENHA, AXE_FILE } = process.env;
const AXE = AXE_FILE ? fs.readFileSync(AXE_FILE, "utf8") : null;
const WS = "/w/estudio-aurora";
const ROTAS = [
  ["inicio", `${WS}/overview`],
  ["avisos", `${WS}/notifications`],
  ["criar-rapida", `${WS}/create/quick`],
  ["editores", `${WS}/create`],
  ["calendario", `${WS}/calendar`],
  ["fila", `${WS}/queue`],
  ["publicadas", `${WS}/history`],
  ["biblioteca", `${WS}/library`],
  ["campanhas", `${WS}/campaigns`],
  ["campanha-nova", `${WS}/campaigns/new`],
  ["padroes", `${WS}/templates`],
  ["resultados", `${WS}/analytics`],
  ["contas", `${WS}/accounts`],
  ["assinatura", `${WS}/billing`],
  ["configuracoes", `${WS}/settings`],
  ["automacoes", `${WS}/automations`],
  ["minha-conta", "/account"],
  // Editor de vídeo: passe STUDIO_ID (projeto com clipes) e, opcional, STUDIO_ERRO_ID (projeto com erro)
  ...(process.env.STUDIO_ID ? [["studio-editor", `${WS}/create/studio/${process.env.STUDIO_ID}`]] : []),
  ...(process.env.STUDIO_ERRO_ID ? [["studio-erro", `${WS}/create/studio/${process.env.STUDIO_ERRO_ID}`]] : []),
];
const PUBLICAS = [["landing", "/"], ["login", "/login"], ["cadastro", "/signup"], ["termos", "/terms"]];
const VAZIO = [["vazio-inicio", "/w/vazio/overview"], ["vazio-biblioteca", "/w/vazio/library"], ["vazio-fila", "/w/vazio/queue"], ["vazio-resultados", "/w/vazio/analytics"]];

// Uma sessão por usuário, reaproveitada em todos os contextos (o login tem limite de tentativas).
const sessoes = new Map();
async function login(b, email) {
  if (sessoes.has(email)) return sessoes.get(email);
  const ctx = await b.newContext();
  const p = await ctx.newPage();
  await p.goto(`${APP}/login`);
  await p.getByLabel("E-mail").fill(email);
  await p.getByLabel("Senha").fill(UX_SENHA);
  await p.getByRole("button", { name: "Entrar" }).click();
  await p.waitForURL(/\/w(\/|$)|\/onboarding/, { timeout: 30000 });
  const estado = await ctx.storageState();
  await ctx.close();
  sessoes.set(email, estado);
  return estado;
}
(async () => {
  fs.mkdirSync(out, { recursive: true });
  const b = await chromium.launch();
  const relatorio = [];
  for (const theme of themesArg.split(",")) {
    for (const w of widthsArg.split(",").map(Number)) {
      const grupos = [[null, PUBLICAS], [UX_EMAIL, ROTAS], [UX_EMAIL_VAZIO, VAZIO]];
      for (const [email, rotas] of grupos) {
        const sel = rotas.filter(([n]) => !filtro || n.includes(filtro));
        if (!sel.length) continue;
        const storageState = email ? await login(b, email) : undefined;
        const ctx = await b.newContext({ viewport: { width: w, height: w < 600 ? 844 : 900 }, colorScheme: theme, locale: "pt-BR", timezoneId: "America/Sao_Paulo", storageState });
        for (const [nome, rota] of sel) {
          const p = await ctx.newPage();
          const erros = [];
          p.on("pageerror", (e) => erros.push(String(e).slice(0, 160)));
          const r = await p.goto(APP + rota, { waitUntil: "networkidle", timeout: 60000 }).catch((e) => ({ status: () => String(e).slice(0, 80) }));
          await p.waitForTimeout(300);
          const overflow = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth).catch(() => -1);
          let axe = [];
          if (AXE) {
            await p.addScriptTag({ content: AXE });
            axe = await p.evaluate(async () => (await window.axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"] } })).violations.map((v) => `${v.id}(${v.nodes.length})`));
          }
          const arq = path.join(out, `${nome}-${w}-${theme}.png`);
          await p.screenshot({ path: arq, fullPage: true });
          const linha = { nome, w, theme, status: r?.status?.(), overflow, erros: erros.length, axe };
          relatorio.push(linha);
          const ok = linha.status === 200 && overflow <= 0 && !erros.length && !axe.length;
          console.log(`${ok ? "✓" : "✗"} ${nome} ${w}px ${theme} · HTTP ${linha.status} · overflow ${overflow} · js ${erros.length}${erros.length ? " " + erros[0] : ""} · axe ${axe.join(",") || 0}`);
          await p.close();
        }
        await ctx.close();
      }
    }
  }
  fs.writeFileSync(path.join(out, "relatorio.json"), JSON.stringify(relatorio, null, 2));
  await b.close();
})().catch((e) => { console.error(e); process.exit(1); });
