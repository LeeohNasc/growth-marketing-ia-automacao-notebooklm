// Homologação do áudio (MP3/M4A) no app local: envio real → análise do worker (modo Edge) → música no projeto →
// exportação → conferência do MP4 com ffprobe. Supabase LOCAL e dados fictícios; nenhum status é alterado à mão.
// uso: LOCAL_DB_URL=… APP=… UX_EMAIL=… UX_SENHA=… SUPA_URL=… SERVICE_KEY=… node scripts/ux/studio-audio-homolog.cjs <pasta-saida>
const { chromium } = require("playwright");
const { execFileSync, spawnSync } = require("node:child_process");
const { createRequire } = require("node:module");
const fs = require("node:fs");
const path = require("node:path");
const webRequire = createRequire(path.join(__dirname, "..", "..", "apps", "web", "package.json"));
const { createClient } = webRequire("@supabase/supabase-js");

const OUT = process.argv[2];
fs.mkdirSync(OUT, { recursive: true });
const FX = path.join(__dirname, "..", "..", "apps", "web", "e2e-render", "site", "fixtures");
const DB = process.env.LOCAL_DB_URL;
if (!DB || !/@(127\.0\.0\.1|localhost):/.test(DB)) throw new Error("LOCAL_DB_URL ausente ou não local");
const { APP, UX_EMAIL, UX_SENHA, SUPA_URL, SERVICE_KEY } = process.env;
const sql = (q) => execFileSync("psql", [DB, "-XAtc", q]).toString().trim();
const results = [];
const check = (ok, msg) => {
  results.push({ ok: !!ok, msg });
  console.log(ok ? "✓" : "✗", msg);
};
const waitFor = async (fn, ms, every = 1000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await fn()) return true;
    await new Promise((r) => setTimeout(r, every));
  }
  return false;
};

(async () => {
  sql("delete from public.auth_rate_limits");
  const slug = sql(`select w.slug from public.workspaces w join public.workspace_members m on m.workspace_id = w.id join auth.users u on u.id = m.user_id where u.email = '${UX_EMAIL}' limit 1`);
  const wsId = sql(`select id from public.workspaces where slug = '${slug}'`);
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, locale: "pt-BR" });
  const p = await ctx.newPage();
  const errors = [];
  p.on("pageerror", (e) => errors.push(String(e)));
  await p.goto(APP + "/login");
  await p.getByLabel("E-mail").fill(UX_EMAIL);
  await p.getByLabel("Senha").fill(UX_SENHA);
  await p.getByRole("button", { name: "Entrar" }).click();
  await p.waitForURL(/\/w\//);

  await p.goto(`${APP}/w/${slug}/create`);
  await p.getByRole("button", { name: "Novo vídeo" }).click();
  await p.waitForURL(/\/create\/studio\//);
  const projectId = p.url().split("/").pop().split(/[?#]/)[0];
  await p.getByLabel("Enviar vídeo para a Biblioteca").setInputFiles(path.join(FX, "split-top.mp4"));
  await p.getByRole("button", { name: "Adicionar split-top à linha do tempo" }).first().waitFor({ timeout: 90_000 });
  await p.getByRole("button", { name: "Adicionar split-top à linha do tempo" }).first().click();
  await p.getByRole("button", { name: /^Clipe 1:/ }).waitFor();

  // aba Áudio → envia MP3 e M4A
  await p.getByRole("tab", { name: /Áudio/ }).click().catch(() => p.getByRole("button", { name: /^Áudio$/ }).click());
  const ids = {};
  for (const f of ["music.mp3", "music.m4a"]) {
    const t0 = sql("select now()");
    await p.getByLabel("Enviar áudio para a Biblioteca").waitFor({ state: "attached" });
    await waitFor(async () => p.getByLabel("Enviar áudio para a Biblioteca").isEnabled(), 30_000, 300);
    await p.getByLabel("Enviar áudio para a Biblioteca").setInputFiles(path.join(FX, f));
    const ok = await waitFor(() => sql(`select count(*) from public.media_assets where workspace_id='${wsId}' and original_filename='${f}' and created_at >= '${t0}'`) === "1", 30_000);
    ids[f] = sql(`select id from public.media_assets where workspace_id='${wsId}' and original_filename='${f}' order by created_at desc limit 1`);
    check(ok, `${f}: enviado para a Biblioteca`);
    if (!ok) {
      console.log("  mensagem do editor:", await p.locator("p[aria-live='polite']").allInnerTexts());
      continue;
    }
    // espera o editor terminar o envio antes do próximo arquivo
    await waitFor(async () => (await p.getByLabel("Música de fundo").locator("option").allInnerTexts()).some((t) => t.trim() === "music"), 30_000, 500);
    const ready = await waitFor(() => sql(`select status from public.media_assets where id='${ids[f]}'`) === "ready", 90_000, 2000);
    const row = sql(`select kind||'|'||mime_type||'|'||status||'|'||coalesce(audio_codec,'-')||'|'||coalesce(duration_ms::text,'-')||'|'||coalesce(width::text,'null')||'|'||storage_path from public.media_assets where id='${ids[f]}'`);
    check(ready && row.startsWith("audio|"), `${f}: analisado pelo worker em modo Edge → ${row.split("|").slice(0, 6).join(" / ")}`);
    check(row.endsWith(f === "music.mp3" ? ".mp3" : ".m4a"), `${f}: caminho no Storage com extensão certa`);
  }
  const jobs = sql(`select string_agg(kind||':'||status, ',') from public.media_jobs where media_asset_id in ('${Object.values(ids).filter(Boolean).join("','")}')`);
  check(/probe:succeeded/.test(jobs) && !/failed/.test(jobs), `fila do worker para os áudios: ${jobs}`);

  // o áudio aparece como música, não como clipe
  await p.reload();
  await p.getByRole("button", { name: /^Clipe 1:/ }).waitFor();
  await p.getByRole("tab", { name: /Áudio/ }).click().catch(() => p.getByRole("button", { name: /^Áudio$/ }).click());
  const select = p.getByLabel("Música de fundo");
  await select.waitFor();
  const opts = await select.locator("optgroup[label='Áudios (MP3/M4A)'] option").allInnerTexts();
  check(opts.length >= 2, `seletor de música lista os áudios: ${opts.join(", ")}`);
  await p.getByRole("tab", { name: /Mídia/ }).click().catch(() => p.getByRole("button", { name: /^Mídia$/ }).click());
  const addAudioBtn = await p.getByRole("button", { name: /Adicionar music à linha do tempo/ }).count();
  check(addAudioBtn === 0, "áudio NÃO aparece na lista de clipes (só vídeos)");
  await p.getByRole("tab", { name: /Áudio/ }).click().catch(() => p.getByRole("button", { name: /^Áudio$/ }).click());

  await p.getByLabel("Música de fundo").selectOption(ids["music.mp3"]);
  const saved = await waitFor(() => sql(`select config->'music'->>'mediaId' from public.studio_projects where id='${projectId}'`) === ids["music.mp3"], 15_000);
  check(saved, "MP3 escolhido como música e salvo no projeto (aceito pela regra do banco)");
  await p.screenshot({ path: path.join(OUT, "h8-musica-mp3.png") });

  // exportar
  await p.getByLabel(/Confirmo que os vídeos e a música/).check();
  await p.getByRole("button", { name: "Exportar vídeo" }).click();
  await p.getByText("Salvo na Biblioteca como mídia nova", { exact: false }).waitFor({ timeout: 180_000 });
  await p.getByRole("link", { name: "Agendar publicação" }).waitFor({ timeout: 120_000 });
  const outId = sql(`select rendered_media_id from public.studio_projects where id='${projectId}'`);
  const out = sql(`select kind||'|'||status||'|'||coalesce(video_codec,'-')||'|'||coalesce(audio_codec,'-')||'|'||duration_ms||'|'||storage_path from public.media_assets where id='${outId}'`).split("|");
  check(out[0] === "video" && out[1] === "ready" && out[3] === "aac", `exportação com música MP3: ${out.slice(0, 5).join(" / ")}`);
  const admin = createClient(SUPA_URL, SERVICE_KEY, { auth: { persistSession: false } });
  const { data, error } = await admin.storage.from("media").download(out[5]);
  if (error) throw error;
  const mp4 = path.join(OUT, "h8-export.mp4");
  fs.writeFileSync(mp4, Buffer.from(await data.arrayBuffer()));
  const streams = execFileSync("ffprobe", ["-v", "error", "-show_entries", "stream=codec_type,codec_name", "-of", "csv=p=0", mp4]).toString().trim().replace(/\n/g, " ");
  const vd = spawnSync("ffmpeg", ["-hide_banner", "-i", mp4, "-map", "0:a", "-af", "volumedetect", "-f", "null", "-"]).stderr.toString();
  const meanLine = vd.match(/mean_volume: (-?[\d.]+) dB/);
  const meanFromRun = meanLine ? Number(meanLine[1]) : null;
  check(/h264/.test(streams) && /aac/.test(streams), `ffprobe do MP4: ${streams}`);
  check(meanFromRun !== null && meanFromRun > -40, `trilha de áudio audível (volume médio ${meanFromRun} dB)`);

  // Composer abre o vídeo; áudio puro nunca é oferecido para publicar
  await p.getByRole("link", { name: "Agendar publicação" }).click();
  await p.waitForURL(/\/create\/quick\?media=/);
  check(p.url().includes(outId), "Composer aberto com o vídeo exportado");
  await p.goto(`${APP}/w/${slug}/create/quick?media=${ids["music.mp3"]}`);
  await p.waitForLoadState("networkidle");
  const quickBody = await p.locator("main").innerText();
  check(!quickBody.includes("music") || /não pode|não é|escolha um vídeo|não encontrad/i.test(quickBody), "Composer não aceita o áudio como mídia da publicação");
  await p.screenshot({ path: path.join(OUT, "h8-composer-audio.png"), fullPage: true });
  await p.goto(`${APP}/w/${slug}/library`);
  await p.waitForLoadState("networkidle");
  await p.screenshot({ path: path.join(OUT, "h8-biblioteca.png") });

  check(errors.length === 0, `sem erros de JavaScript na página (${errors.length})`);
  await browser.close();
  fs.writeFileSync(path.join(OUT, "h8-resultado.json"), JSON.stringify(results, null, 2));
  const bad = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - bad} de ${results.length} verificações OK`);
  process.exit(bad ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(2);
});
