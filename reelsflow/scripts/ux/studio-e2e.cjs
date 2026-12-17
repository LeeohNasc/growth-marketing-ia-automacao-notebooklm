// uso: APP=… UX_EMAIL=… UX_SENHA=… node scripts/ux/studio-e2e.cjs <pasta-saida>  (ambiente de scripts/ux/ambiente-ux.sh)
// Fluxo REAL do Editor de vídeo no app local (Supabase local, dados fictícios): envio → edição → música → autosave → exportação → Composer.
const { chromium } = require("playwright");
const { execFileSync, spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const OUT = process.argv[2];
fs.mkdirSync(OUT, { recursive: true });
const FX = path.join(__dirname, "..", "..", "apps", "web", "e2e-render", "site", "fixtures"); // gerados pelo global-setup dos testes de render
const DB = "postgresql://postgres:postgres@127.0.0.1:57622/postgres";
const log = (...a) => console.log("•", ...a);
const check = (ok, msg) => {
  console.log(ok ? "  OK " : "  FALHA ", msg);
  if (!ok) process.exitCode = 1;
};
const band = (f, hz, from, len) => {
  const r = spawnSync("ffmpeg", ["-nostats", "-ss", String(from), "-t", String(len), "-i", f, "-af", `bandpass=f=${hz}:width_type=q:w=30,volumedetect`, "-f", "null", "-"], { encoding: "utf8" });
  return Number(/mean_volume: (-?[\d.]+)/.exec(r.stderr)?.[1] ?? -99);
};
const pixel = (f, t) => {
  const raw = execFileSync("ffmpeg", ["-v", "error", "-ss", String(t), "-i", f, "-frames:v", "1", "-vf", "crop=20:20:530:950", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"]);
  const s = [0, 0, 0];
  for (let i = 0; i < raw.length; i += 3) for (let c = 0; c < 3; c++) s[c] += raw[i + c];
  return s.map((v) => Math.round(v / (raw.length / 3)));
};

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, locale: "pt-BR", timezoneId: "America/Sao_Paulo", acceptDownloads: true });
  const p = await ctx.newPage();
  const errors = [];
  p.on("pageerror", (e) => errors.push(String(e)));
  await p.goto(process.env.APP + "/login");
  await p.getByLabel("E-mail").fill(process.env.UX_EMAIL);
  await p.getByLabel("Senha").fill(process.env.UX_SENHA);
  await p.getByRole("button", { name: "Entrar" }).click();
  await p.waitForURL(/\/w\//);
  const slug = /\/w\/([^/]+)/.exec(p.url())[1];

  log("novo projeto");
  await p.goto(`${process.env.APP}/w/${slug}/create`);
  await p.screenshot({ path: path.join(OUT, "01-hub.png"), fullPage: true });
  await p.getByRole("button", { name: "Novo vídeo" }).click();
  await p.waitForURL(/\/create\/studio\//);
  const projectUrl = p.url();
  await p.screenshot({ path: path.join(OUT, "02-vazio.png") });

  log("envio de 3 vídeos reais para a Biblioteca pelo editor");
  for (const f of ["split-top.mp4", "split-bottom.mp4", "split-podcast-44k.mp4"]) {
    await p.getByLabel("Enviar vídeo para a Biblioteca").setInputFiles(path.join(FX, f));
    await p.getByRole("button", { name: `Adicionar ${f.replace(".mp4", "")} à linha do tempo` }).waitFor({ timeout: 60_000 });
  }
  log("sequência A → B → A");
  await p.getByRole("button", { name: "Adicionar split-top à linha do tempo" }).click();
  await p.getByRole("button", { name: /^Clipe 1:/ }).waitFor();
  await p.getByRole("button", { name: "Adicionar split-bottom à linha do tempo" }).click();
  await p.getByRole("button", { name: /^Clipe 2:/ }).waitFor();
  await p.getByRole("button", { name: "Adicionar split-top à linha do tempo" }).click();
  await p.getByRole("button", { name: /^Clipe 3:/ }).waitFor();
  const clipNames = async () => (await p.getByRole("button", { name: /^Clipe \d+:/ }).allTextContents()).map((s) => s.replace(/\d+:\d+.*$/, "").trim());
  check(JSON.stringify(await clipNames()) === JSON.stringify(["split-top", "split-bottom", "split-top"]), `ordem inicial ${JSON.stringify(await clipNames())}`);

  log("cortes pelo painel de propriedades");
  const setTrim = async (n, inS, outS) => {
    await p.getByRole("button", { name: new RegExp(`^Clipe ${n}:`) }).click();
    if (inS !== null) await p.getByLabel("Início no original (s)").fill(String(inS));
    if (outS !== null) await p.getByLabel("Fim no original (s)").fill(String(outS));
  };
  await setTrim(1, 1, 3);
  await setTrim(2, null, 2);
  await setTrim(3, 4, 5);
  const totalTxt = await p.getByText(/^\d+ clipes · /).textContent();
  check(/0:05\.0/.test(totalTxt), `duração total 5 s: "${totalTxt}"`);

  log("dividir no cursor + desfazer/refazer");
  const ruler = p.getByTestId("timeline").locator("div.cursor-pointer").first();
  const rb = await ruler.boundingBox();
  const c2 = await p.getByRole("button", { name: /^Clipe 2:/ }).boundingBox(); // 2–4 s
  await p.mouse.click(c2.x + 0.6 * c2.width, rb.y + rb.height / 2);
  await p.getByRole("button", { name: /^Dividir/ }).click();
  check((await p.getByRole("button", { name: /^Clipe \d+:/ }).count()) === 4, "dividir → 4 clipes");
  await p.keyboard.press("Control+z");
  check((await p.getByRole("button", { name: /^Clipe \d+:/ }).count()) === 3, "Ctrl+Z → 3 clipes");
  await p.keyboard.press("Control+Shift+z");
  check((await p.getByRole("button", { name: /^Clipe \d+:/ }).count()) === 4, "Ctrl+Shift+Z → 4 clipes");
  await p.getByRole("button", { name: "Desfazer (Ctrl+Z)" }).click();
  check((await p.getByRole("button", { name: /^Clipe \d+:/ }).count()) === 3, "botão Desfazer → 3 clipes");

  log("reordenar, duplicar, excluir");
  await p.getByRole("button", { name: /^Clipe 2:/ }).click();
  await p.getByRole("button", { name: "Mover clipe para a esquerda" }).click();
  check(JSON.stringify(await clipNames()) === JSON.stringify(["split-bottom", "split-top", "split-top"]), "mover para a esquerda");
  await p.getByRole("button", { name: "Mover clipe para a direita" }).click();
  check(JSON.stringify(await clipNames()) === JSON.stringify(["split-top", "split-bottom", "split-top"]), "mover de volta");
  await p.getByRole("button", { name: "Duplicar", exact: true }).click();
  check((await p.getByRole("button", { name: /^Clipe \d+:/ }).count()) === 4, "duplicar → 4 clipes");
  await p.getByRole("button", { name: "Excluir", exact: true }).click();
  check((await p.getByRole("button", { name: /^Clipe \d+:/ }).count()) === 3, "excluir → 3 clipes");

  log("música com fade de entrada");
  await p.getByRole("tab", { name: "Áudio" }).click();
  await p.getByLabel("Música de fundo").selectOption({ label: "split-podcast-44k" });
  await p.getByText("Entrada", { exact: true }).waitFor();
  await p.locator("label", { hasText: "Entrada" }).locator('input[type="range"]').fill("2");
  await p.locator("label", { hasText: "Volume" }).first().locator('input[type="range"]').fill("1");
  await p.getByRole("status").filter({ hasText: /^Salvo$/ }).waitFor({ timeout: 15_000 });
  await p.waitForTimeout(400);
  await p.screenshot({ path: path.join(OUT, "03-editor-1440.png") });

  log("salvamento automático: recarregar mantém a edição");
  await p.reload();
  await p.getByRole("button", { name: /^Clipe 3:/ }).waitFor({ timeout: 30_000 });
  const saved = JSON.parse(execFileSync("psql", [DB, "-XAtc", `select config from public.studio_projects where id = '${projectUrl.split("/").pop()}'`]).toString());
  check(saved.clips.length === 3 && saved.music && saved.music.fadeInS === 2 && saved.music.volume === 1, `config salva no banco: ${saved.clips.length} clipes, música fadeIn ${saved.music?.fadeInS}`);

  log("prévia reproduz");
  await p.getByRole("button", { name: /^Clipe 2:/ }).click();
  await p.getByRole("button", { name: /Reproduzir/ }).click();
  await p.waitForTimeout(1200);
  await p.screenshot({ path: path.join(OUT, "04-reproduzindo.png") });
  await p.getByRole("button", { name: /Pausar/ }).click();
  const t = await p.getByText(/^\d+:\d+\.\d \/ /).textContent();
  check(!/^0:02\.0 \//.test(t), `cursor avançou durante a reprodução: ${t}`);

  log("exportar");
  await p.getByLabel(/Confirmo que os vídeos e a música/).check();
  const t0 = Date.now();
  await p.getByRole("button", { name: "Exportar vídeo" }).click();
  await p.getByText("Salvo na Biblioteca como mídia nova", { exact: false }).waitFor({ timeout: 180_000 });
  log(`exportado em ${((Date.now() - t0) / 1000).toFixed(1)} s (render + envio)`);
  await p.screenshot({ path: path.join(OUT, "05-exportado.png") });
  const dl = p.waitForEvent("download");
  await p.getByRole("link", { name: "Baixar MP4" }).click();
  const file = path.join(OUT, "exportado.mp4");
  await (await dl).saveAs(file);
  const info = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-show_streams", "-show_format", "-of", "json", file]).toString());
  const v = info.streams.find((s) => s.codec_type === "video");
  check(v.codec_name === "h264" && v.width === 1080 && v.height === 1920, `vídeo ${v.codec_name} ${v.width}×${v.height}`);
  check(Math.abs(Number(info.format.duration) - 5) < 0.15, `duração ${info.format.duration}`);
  const near = (a, b) => a.every((x, i) => Math.abs(x - b[i]) <= 40);
  check(near(pixel(file, 1), [214, 40, 40]) && near(pixel(file, 3), [29, 78, 216]) && near(pixel(file, 4.5), [214, 40, 40]), "cores na ordem A → B → A");
  const e440 = band(file, 440, 0.3, 1.4), e880 = band(file, 880, 2.3, 1.4), m0 = band(file, 660, 0, 0.4), m1 = band(file, 660, 3, 1);
  check(e440 > -35 && e880 > -35, `áudio dos clipes presente (440 Hz ${e440} dB, 880 Hz ${e880} dB)`);
  check(m1 > -35 && m1 - m0 > 10, `música com fade de entrada (início ${m0} dB → depois ${m1} dB)`);

  log("Biblioteca e Composer");
  const row = execFileSync("psql", [DB, "-XAtc", `select m.id||'|'||m.status||'|'||coalesce(m.source_studio_id::text,'')||'|'||p.render_status from public.studio_projects p join public.media_assets m on m.id = p.rendered_media_id where p.id = '${projectUrl.split("/").pop()}'`]).toString().trim();
  const [mediaId, status, src, rs] = row.split("|");
  check(src === projectUrl.split("/").pop() && rs === "processing", `mídia nova ligada ao projeto (status ${status}, projeto ${rs})`);
  // O worker de análise não roda neste ambiente local: simulamos só o resultado dele (processing → ready).
  execFileSync("psql", [DB, "-Xqc", `update public.media_assets set status = 'processing' where id = '${mediaId}' and status = 'uploaded'; update public.media_assets set status = 'ready', duration_ms = 5000, width = 1080, height = 1920 where id = '${mediaId}'`]);
  await p.getByRole("link", { name: "Agendar publicação" }).waitFor({ timeout: 20_000 });
  await p.getByRole("link", { name: "Agendar publicação" }).click();
  await p.waitForURL(/\/create\/quick\?media=/);
  await p.waitForLoadState("networkidle");
  await p.screenshot({ path: path.join(OUT, "06-composer.png") });
  check(p.url().includes(mediaId), "Composer aberto com o vídeo exportado");

  log("duplicar e excluir projeto (com confirmação)");
  await p.goto(projectUrl);
  await p.getByRole("button", { name: "Duplicar projeto" }).click();
  await p.waitForURL((u) => u.pathname.includes("/create/studio/") && !u.href.startsWith(projectUrl));
  check((await p.getByRole("textbox", { name: "Nome do projeto" }).inputValue()).startsWith("Cópia de"), "cópia criada");
  await p.getByRole("button", { name: /^Clipe 3:/ }).waitFor({ timeout: 30_000 });
  await p.getByRole("button", { name: "Excluir projeto" }).click();
  await p.getByRole("button", { name: "Excluir projeto" }).last().click();
  await p.waitForURL(/ok=studio_deleted/);
  check(true, "cópia excluída após confirmação");

  log("campo decimal: digitar 1,5 caractere a caractere");
  await p.goto(projectUrl);
  await p.getByRole("button", { name: /^Clipe 1:/ }).waitFor({ timeout: 30_000 });
  await p.getByRole("button", { name: "Reproduzir (espaço)" }).waitFor();
  await p.getByRole("button", { name: /^Clipe 1:/ }).click();
  const fi = p.getByLabel("Início no original (s)");
  await fi.fill("");
  await fi.pressSequentially("1,5");
  await fi.press("Enter");
  check((await fi.inputValue()) === "1.5", `início aceito como 1.5 (campo: ${await fi.inputValue()})`);
  await p.keyboard.press("Control+z");
  await p.screenshot({ path: path.join(OUT, "03b-editor-final-1440.png") });

  log("celular 390");
  const m = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, locale: "pt-BR", storageState: await ctx.storageState() });
  const mp = await m.newPage();
  await mp.goto(projectUrl);
  await mp.getByRole("button", { name: /^Clipe 3:/ }).waitFor({ timeout: 30_000 });
  const overflow = await mp.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  check(overflow <= 0, `sem rolagem horizontal no celular (excesso ${overflow}px)`);
  await mp.screenshot({ path: path.join(OUT, "07-mobile-390.png"), fullPage: true });

  check(errors.length === 0, `sem erros de página ${errors.join(" | ")}`);
  await browser.close();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
