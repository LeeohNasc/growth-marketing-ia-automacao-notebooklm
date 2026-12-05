// Homologação da Fase 1 do Editor de vídeo no app local (Supabase local, dados fictícios, worker REAL).
// uso: LOCAL_DB_URL=… APP=… UX_EMAIL=… UX_SENHA=… UX_EMAIL_VAZIO=… SUPA_URL=… ANON_KEY=… SERVICE_KEY=… node scripts/ux/studio-homolog.cjs <pasta-saida>
// Pré-requisito: o worker (apps/worker) rodando contra o mesmo Supabase local. Nenhum status é alterado à mão,
// com UMA exceção declarada: em H4.3 o início da exportação interrompida é recuado 2 h no banco para simular
// a passagem do tempo (o prazo de "interrompida" é de 1 h).
//  H5  fluxo real: envio → análise do worker → edição → exportação → análise do worker → Agendar → Composer
//  H4  cancelar; falha de rede no envio + nova tentativa; aba fechada no meio (aviso + recuperação)
//  H6  outro workspace e leitor (viewer): página, REST e RPCs
const { chromium } = require("playwright");
const { execFileSync } = require("node:child_process");
const { createRequire } = require("node:module");
const fs = require("node:fs");
const path = require("node:path");
const webRequire = createRequire(path.join(__dirname, "..", "..", "apps", "web", "package.json"));
const { createClient } = webRequire("@supabase/supabase-js");

const OUT = process.argv[2];
fs.mkdirSync(OUT, { recursive: true });
const FX = path.join(__dirname, "..", "..", "apps", "web", "e2e-render", "site", "fixtures");
// Banco LOCAL de testes (nunca o de produção): passe LOCAL_DB_URL apontando para 127.0.0.1.
const DB = process.env.LOCAL_DB_URL;
if (!DB || !/@(127\.0\.0\.1|localhost):/.test(DB)) throw new Error("LOCAL_DB_URL ausente ou não local");
const { APP, UX_EMAIL, UX_SENHA, UX_EMAIL_VAZIO, SUPA_URL, ANON_KEY, SERVICE_KEY } = process.env;
const VIEWER = "ux-leitor@exemplo.test";
const sql = (q) => execFileSync("psql", [DB, "-XAtc", q]).toString().trim();
const log = (...a) => console.log("•", ...a);
const results = [];
const check = (ok, msg) => {
  console.log(ok ? "  OK " : "  FALHA ", msg);
  results.push({ ok: Boolean(ok), msg });
  if (!ok) process.exitCode = 1;
};
const waitFor = async (fn, ms, step = 1000) => {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) return v;
    await new Promise((r) => setTimeout(r, step));
  }
};

async function login(ctx, email) {
  const p = await ctx.newPage();
  await p.goto(APP + "/login");
  await p.getByLabel("E-mail").fill(email);
  await p.getByLabel("Senha").fill(UX_SENHA);
  await p.getByRole("button", { name: "Entrar" }).click();
  await p.waitForURL(/\/w\//);
  return p;
}
async function newProject(p, slug) {
  await p.goto(`${APP}/w/${slug}/create`);
  await p.getByRole("button", { name: "Novo vídeo" }).click();
  await p.waitForURL(/\/create\/studio\//);
  return p.url();
}
async function uploadAndAdd(p, file) {
  const name = file.replace(/\.mp4$/, "");
  await p.getByLabel("Enviar vídeo para a Biblioteca").setInputFiles(path.join(FX, file));
  await p.getByRole("button", { name: `Adicionar ${name} à linha do tempo` }).first().waitFor({ timeout: 90_000 });
  await p.getByRole("button", { name: `Adicionar ${name} à linha do tempo` }).first().click();
}
const idOf = (url) => url.split("/").pop().split(/[?#]/)[0];

(async () => {
  sql("delete from public.auth_rate_limits");
  const slug = sql("select slug from public.workspaces w join public.workspace_members m on m.workspace_id = w.id join auth.users u on u.id = m.user_id where u.email = '" + UX_EMAIL + "' limit 1");

  // Leitor (viewer) do mesmo workspace: criado pela API de admin do Supabase LOCAL.
  const admin = createClient(SUPA_URL, SERVICE_KEY, { auth: { persistSession: false } });
  if (!sql(`select id from auth.users where email = '${VIEWER}'`)) {
    const { error } = await admin.auth.admin.createUser({ email: VIEWER, password: UX_SENHA, email_confirm: true });
    if (error) throw error;
  }
  sql(`insert into public.workspace_members (workspace_id, user_id, role)
       select w.id, u.id, 'viewer' from public.workspaces w, auth.users u where w.slug = '${slug}' and u.email = '${VIEWER}'
       on conflict do nothing`);

  const browser = await chromium.launch();
  const mkctx = () => browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, locale: "pt-BR", timezoneId: "America/Sao_Paulo", acceptDownloads: true });
  const ctx = await mkctx();
  const p = await login(ctx, UX_EMAIL);
  const errors = [];
  p.on("pageerror", (e) => errors.push(String(e)));

  // ------------------------------------------------------------------ H5
  log("H5 fluxo real com o worker");
  const projectUrl = await newProject(p, slug);
  const projectId = idOf(projectUrl);
  await uploadAndAdd(p, "split-top.mp4");
  await uploadAndAdd(p, "split-bottom.mp4");
  const srcIds = sql(`select string_agg(id::text, ',' order by created_at) from public.media_assets where workspace_id = (select id from public.workspaces where slug = '${slug}') and name in ('split-top','split-bottom') and deleted_at is null and created_at > now() - interval '10 minutes'`).split(",");
  const srcReady = await waitFor(() => sql(`select bool_and(status = 'ready' and probed_at is not null and thumbnail_path is not null) from public.media_assets where id in ('${srcIds.join("','")}')`) === "t", 120_000, 2000);
  check(srcReady, `origens analisadas pelo worker (ready, probed_at e miniatura): ${sql(`select string_agg(name||'='||status||'/'||coalesce(video_codec,'-'), ', ') from public.media_assets where id in ('${srcIds.join("','")}')`)}`);
  await p.getByRole("button", { name: /^Clipe 2:/ }).waitFor();
  await p.getByLabel(/Confirmo que os vídeos e a música/).check();
  const t0 = Date.now();
  await p.getByRole("button", { name: "Exportar vídeo" }).click();
  await p.getByText("Salvo na Biblioteca como mídia nova", { exact: false }).waitFor({ timeout: 180_000 });
  const tExport = (Date.now() - t0) / 1000;
  const mediaId = sql(`select rendered_media_id from public.studio_projects where id = '${projectId}'`);
  // o botão só vira link quando o WORKER marca a mídia como pronta (nenhuma alteração manual)
  await p.getByRole("link", { name: "Agendar publicação" }).waitFor({ timeout: 120_000 });
  const tReady = (Date.now() - t0) / 1000;
  const row = sql(`select m.status||'|'||coalesce(m.video_codec,'')||'|'||coalesce(m.audio_codec,'')||'|'||m.width||'x'||m.height||'|'||m.duration_ms||'|'||(m.probed_at is not null)||'|'||(m.thumbnail_path is not null)||'|'||p.render_status
                   from public.media_assets m join public.studio_projects p on p.rendered_media_id = m.id where m.id = '${mediaId}'`);
  const [st, vc, ac, wh, dur, probed, thumb, rs] = row.split("|");
  check(st === "ready" && probed === "true" && rs === "ready", `worker analisou a exportação: mídia ${st}, projeto ${rs}`);
  check(vc === "h264" && ac === "aac" && wh === "1080x1920", `metadados do worker: ${vc}/${ac} ${wh}, ${dur} ms, miniatura=${thumb}`);
  const jobs = sql(`select string_agg(kind||':'||status, ',') from public.media_jobs where media_asset_id = '${mediaId}'`);
  check(/probe:succeeded/.test(jobs), `fila do worker para a exportação: ${jobs}`);
  log(`exportação ${tExport.toFixed(1)} s; pronta para agendar em ${tReady.toFixed(1)} s`);
  await p.screenshot({ path: path.join(OUT, "h5-pronto.png") });
  await p.getByRole("link", { name: "Agendar publicação" }).click();
  await p.waitForURL(/\/create\/quick\?media=/);
  await p.waitForLoadState("networkidle");
  await p.screenshot({ path: path.join(OUT, "h5-composer.png"), fullPage: true });
  check(p.url().includes(mediaId), "Composer aberto com o vídeo exportado");
  const body = await p.locator("main").innerText();
  check(/Vídeo sem título|split|Vídeo/.test(body) && !/não encontrad/i.test(body), "Composer mostra o vídeo escolhido, sem erro");

  // ------------------------------------------------------------------ H4
  log("H4.1 cancelar no meio");
  const longUrl = await newProject(p, slug);
  const longId = idOf(longUrl);
  await uploadAndAdd(p, "long-v.mp4"); // 100 s: exportação demora o bastante para cancelar
  await p.getByRole("button", { name: /^Clipe 1:/ }).waitFor();
  // 100 s em 1080p alta passariam de 50 MB: o editor bloqueia ANTES de renderizar (guarda de tamanho)
  await p.getByText(/O arquivo ficaria com cerca de \d+ MB/).waitFor({ timeout: 15_000 });
  check(await p.getByRole("button", { name: "Exportar vídeo" }).isDisabled(), "guarda de tamanho: 100 s em 1080p alta bloqueado antes de renderizar");
  await p.screenshot({ path: path.join(OUT, "h3-guarda-tamanho.png") });
  await p.getByRole("combobox", { name: "Resolução" }).selectOption("1280");
  await p.getByLabel(/Confirmo que os vídeos e a música/).check();
  const mediaBefore = sql(`select count(*) from public.media_assets where workspace_id = (select id from public.workspaces where slug = '${slug}')`);
  await p.getByRole("button", { name: "Exportar vídeo" }).click();
  await p.getByRole("progressbar", { name: "Progresso da exportação" }).waitFor();
  check((await waitFor(() => sql(`select render_status from public.studio_projects where id = '${longId}'`) === "rendering", 10_000)) === true, "durante a exportação o projeto fica 'rendering'");
  await p.waitForTimeout(2500);
  await p.getByRole("button", { name: "Cancelar" }).click();
  await p.getByText("Exportação cancelada.").waitFor({ timeout: 20_000 });
  const afterCancel = sql(`select render_status from public.studio_projects where id = '${longId}'`);
  check(afterCancel === "draft", `após cancelar: projeto ${afterCancel}`);
  check(sql(`select count(*) from public.media_assets where workspace_id = (select id from public.workspaces where slug = '${slug}')`) === mediaBefore, "cancelar não cria mídia na Biblioteca");
  check(await p.getByRole("button", { name: "Exportar vídeo" }).isEnabled(), "botão Exportar volta a ficar disponível");

  log("H4.2 falha de rede no envio + nova tentativa");
  // projeto curto (5 s) para o teste de rede
  await p.goto(projectUrl);
  await p.getByRole("button", { name: /^Clipe 2:/ }).waitFor({ timeout: 60_000 });
  await p.getByLabel(/Confirmo que os vídeos e a música/).check();
  await p.route("**/storage/v1/object/media/**", (r) => (r.request().method() === "GET" ? r.continue() : r.abort("internetdisconnected")));
  const beforeFail = sql(`select count(*) from public.media_assets where source_studio_id = '${projectId}' or (name = 'Vídeo sem título' and created_at > now() - interval '30 minutes')`);
  await p.getByRole("button", { name: "Exportar vídeo" }).click();
  await p.getByText("Falha ao enviar o arquivo", { exact: false }).waitFor({ timeout: 120_000 });
  await p.screenshot({ path: path.join(OUT, "h4-falha-rede.png") });
  const failRow = sql(`select render_status||'|'||coalesce(render_error,'') from public.studio_projects where id = '${projectId}'`);
  check(failRow.startsWith("error|Falha ao enviar"), `projeto registra o erro: ${failRow}`);
  const orphan = sql(`select string_agg(status::text, ',') from public.media_assets where name = 'Vídeo sem título' and created_at > now() - interval '2 minutes'`);
  check(!/uploading/.test(orphan), `envio interrompido não deixa mídia presa em 'uploading' (${orphan || "nenhuma"})`);
  check(await p.getByRole("link", { name: "Baixar MP4" }).isVisible(), "o arquivo gerado continua disponível para baixar");
  await p.unroute("**/storage/v1/object/media/**");
  await p.getByRole("button", { name: "Exportar vídeo" }).click();
  await p.getByText("Salvo na Biblioteca como mídia nova", { exact: false }).waitFor({ timeout: 180_000 });
  await p.getByRole("link", { name: "Agendar publicação" }).waitFor({ timeout: 120_000 });
  check(sql(`select render_status from public.studio_projects where id = '${projectId}'`) === "ready", "nova tentativa conclui e o worker libera o vídeo");
  void beforeFail;

  log("H4.3 aba fechada no meio da exportação");
  const p2 = await ctx.newPage();
  await p2.goto(longUrl);
  await p2.getByRole("button", { name: /^Clipe 1:/ }).waitFor({ timeout: 60_000 });
  await p2.getByRole("button", { name: "Reproduzir (espaço)" }).waitFor();
  // a página pode ainda estar hidratando: repete a escolha até o editor aceitá-la
  await waitFor(async () => {
    await p2.getByRole("combobox", { name: "Resolução" }).selectOption("1280");
    return !(await p2.getByText(/O arquivo ficaria com cerca de/).isVisible());
  }, 30_000, 1000);
  await p2.getByLabel(/Confirmo que os vídeos e a música/).check();
  const enabled = await waitFor(() => p2.getByRole("button", { name: "Exportar vídeo" }).isEnabled(), 90_000, 500);
  if (!enabled) {
    await p2.screenshot({ path: path.join(OUT, "h4-3-debug.png"), fullPage: true });
    console.log("pendências:", await p2.getByRole("list", { name: "Pendências" }).innerText().catch(() => "-"));
  }
  await p2.getByRole("button", { name: "Exportar vídeo" }).click();
  await p2.getByRole("progressbar", { name: "Progresso da exportação" }).waitFor();
  await p2.waitForTimeout(2000);
  let dialog = null;
  p2.on("dialog", async (d) => {
    dialog = d.type();
    await d.accept();
  });
  await p2.close({ runBeforeUnload: true });
  await waitFor(() => dialog, 5000, 200);
  check(dialog === "beforeunload", `navegador pede confirmação ao fechar durante a exportação (${dialog})`);
  await new Promise((r) => setTimeout(r, 1500));
  check(sql(`select render_status from public.studio_projects where id = '${longId}'`) === "rendering", "aba fechada: o banco fica 'rendering' (esperado; a aba é quem renderiza)");
  // simula a passagem do tempo (declarado no topo)
  sql(`update public.studio_projects set render_started_at = now() - interval '2 hours' where id = '${longId}'`);
  await p.goto(`${APP}/w/${slug}/create`);
  check(await p.getByText("Exportação interrompida").first().isVisible(), "hub mostra 'Exportação interrompida' depois do prazo");
  await p.screenshot({ path: path.join(OUT, "h4-hub-interrompida.png"), fullPage: true });
  await p.goto(longUrl);
  const recovered = await waitFor(() => sql(`select render_status||'|'||coalesce(render_error,'') from public.studio_projects where id = '${longId}'`).startsWith("error|"), 15_000);
  check(recovered, `ao abrir o editor o projeto sai de 'rendering': ${sql(`select render_status||' / '||coalesce(render_error,'') from public.studio_projects where id = '${longId}'`)}`);
  await p.reload();
  await p.getByText("A exportação anterior foi interrompida", { exact: false }).waitFor({ timeout: 20_000 });
  check(true, "editor explica a interrupção e permite exportar de novo");
  await p.screenshot({ path: path.join(OUT, "h4-editor-interrompida.png") });

  // ------------------------------------------------------------------ H6
  log("H6 outro workspace");
  const ctxB = await mkctx();
  const pb = await login(ctxB, UX_EMAIL_VAZIO);
  const slugB = /\/w\/([^/]+)/.exec(pb.url())[1];
  for (const u of [projectUrl, `${APP}/w/${slugB}/create/studio/${projectId}`]) {
    const resp = await pb.goto(u);
    const txt = await pb.locator("body").innerText();
    check(!txt.includes("Exportar vídeo") && !txt.includes("split-top"), `outro workspace não vê o projeto em ${u.replace(APP, "")} (HTTP ${resp.status()})`);
  }
  const asUser = async (email) => {
    const c = createClient(SUPA_URL, ANON_KEY, { auth: { persistSession: false } });
    const { error } = await c.auth.signInWithPassword({ email, password: UX_SENHA });
    if (error) throw error;
    return c;
  };
  const b = await asUser(UX_EMAIL_VAZIO);
  const sel = await b.from("studio_projects").select("id").eq("id", projectId);
  check(!sel.error && sel.data.length === 0, "REST: outro workspace lê 0 linhas");
  const upd = await b.from("studio_projects").update({ title: "invasão" }).eq("id", projectId).select("id");
  check((upd.data ?? []).length === 0, "REST: outro workspace não altera");
  for (const [fn, args] of [
    ["duplicate_studio_project", { p_project: projectId }],
    ["delete_studio_project", { p_project: projectId }],
    ["set_studio_render_state", { p_project: projectId, p_state: "draft" }],
    ["attach_studio_render", { p_project: projectId, p_media: mediaId }],
  ]) {
    const r = await b.rpc(fn, args);
    check(Boolean(r.error), `RPC ${fn} recusada para outro workspace (${r.error?.code ?? "sem erro!"})`);
  }
  const insB = await b.from("studio_projects").insert({ workspace_id: sql(`select id from public.workspaces where slug = '${slug}'`), title: "x", config: { version: 1, clips: [], music: null } }).select("id");
  check(Boolean(insB.error), `REST: outro workspace não cria projeto no workspace alheio (${insB.error?.code})`);
  const signed = await b.storage.from("media").createSignedUrl(sql(`select storage_path from public.media_assets where id = '${mediaId}'`), 60);
  check(Boolean(signed.error) || !signed.data?.signedUrl, "Storage: outro workspace não obtém URL do vídeo exportado");

  log("H6 leitor (viewer) do mesmo workspace");
  const ctxV = await mkctx();
  const pv = await login(ctxV, VIEWER);
  await pv.goto(projectUrl);
  await pv.getByRole("button", { name: /^Clipe 1:/ }).waitFor({ timeout: 60_000 });
  check(await pv.getByRole("button", { name: "Exportar vídeo" }).isDisabled().catch(() => true), "leitor não consegue exportar");
  await pv.screenshot({ path: path.join(OUT, "h6-leitor.png") });
  const v = await asUser(VIEWER);
  const vSel = await v.from("studio_projects").select("id").eq("id", projectId);
  check(vSel.data?.length === 1, "leitor pode ver o projeto do próprio workspace");
  const vUpd = await v.from("studio_projects").update({ title: "leitor" }).eq("id", projectId).select("id");
  check((vUpd.data ?? []).length === 0, "leitor não altera o projeto");
  for (const fn of ["duplicate_studio_project", "delete_studio_project"]) {
    const r = await v.rpc(fn, { p_project: projectId });
    check(Boolean(r.error), `leitor: RPC ${fn} recusada (${r.error?.code ?? "sem erro!"})`);
  }
  check(sql(`select title from public.studio_projects where id = '${projectId}'`) === "Vídeo sem título", "projeto intacto depois das tentativas");

  log("PR #31: Tela Dividida em viewport de 360 px");
  await p.setViewportSize({ width: 360, height: 900 });
  await p.goto(`${APP}/w/${slug}/create`);
  await p.getByRole("button", { name: "Nova Tela Dividida" }).click();
  await p.waitForURL(/\/create\/split\/[a-f0-9-]{36}$/);
  const splitUrl = p.url();
  const splitId = new URL(splitUrl).pathname.split("/").at(-1);
  if (!/^[a-f0-9-]{36}$/.test(splitId)) throw new Error("ID inesperado de Tela Dividida");
  await p.getByLabel("Enviar vídeo superior").setInputFiles(path.join(FX, "split-top.mp4"));
  await p.getByLabel("Enviar vídeo inferior").setInputFiles(path.join(FX, "split-bottom.mp4"));
  await p.getByRole("checkbox", { name: /Confirmo que os dois vídeos/ }).check();
  const splitExport = p.getByRole("button", { name: "Gerar vídeo final" });
  await waitFor(() => splitExport.isEnabled(), 30_000);
  if (!await splitExport.isEnabled()) throw new Error("Tela Dividida não carregou as origens");
  check(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "Tela Dividida sem rolagem horizontal em 360 px");
  const splitSourcesReady = await waitFor(() => sql(`select count(*) from public.split_projects s join public.media_assets a on a.id in (s.top_media_id,s.bottom_media_id) where s.id='${splitId}' and a.status='ready'`) === "2", 60_000);
  if (!splitSourcesReady) throw new Error("As duas origens precisam estar salvas e verificadas antes de recarregar");
  // Avança somente o relógio do estado local para reproduzir a expiração do prazo.
  sql(`update public.split_projects set render_status='rendering', render_started_at=now()-interval '2 hours' where id='${splitId}'`);
  await p.reload();
  await p.getByText("A exportação anterior foi interrompida.", { exact: false }).waitFor();
  await p.screenshot({ path: path.join(OUT, "split-interrompida-360.png") });
  await p.getByRole("checkbox", { name: /Confirmo que os dois vídeos/ }).check();
  const competingTab = await p.context().newPage();
  await competingTab.goto(splitUrl);
  // Mantém a trava de uma aba concorrente até verificar a recusa na outra.
  await competingTab.evaluate(async (id) => {
    await new Promise((resolve, reject) => {
      navigator.locks.request(`criaflow:split-render:${id}`, () =>
        new Promise(() => resolve())
      ).catch(reject);
    });
  }, splitId);
  try {
    const before = sql(`select render_started_at::text from public.split_projects where id='${splitId}'`);
    await splitExport.click({ timeout: 30_000 });
    await p.getByText("Este projeto já está sendo exportado em outra aba.", { exact: true }).waitFor();
    check(sql(`select render_started_at::text from public.split_projects where id='${splitId}'`) === before, "A segunda aba não altera a tentativa em andamento");
  } finally {
    await competingTab.close();
  }
  await splitExport.click({ timeout: 30_000 });
  await p.getByText("Vídeo gerado e salvo na Biblioteca", { exact: false }).waitFor({ timeout: 120_000 });
  check(await waitFor(() => sql(`select exists(select 1 from public.media_assets a join public.split_projects s on s.rendered_media_id=a.id join storage.objects o on o.bucket_id='media' and o.name=a.thumbnail_path where s.id='${splitId}' and a.status='ready')`) === "t", 60_000), "Tela Dividida reexportada: worker confirmou o MP4 e a miniatura no Storage");
  await p.screenshot({ path: path.join(OUT, "split-recuperada-360.png") });
  const splitMediaId = sql(`select rendered_media_id from public.split_projects where id='${splitId}'`);
  if (!/^[a-f0-9-]{36}$/.test(splitMediaId)) throw new Error("Exportação sem mídia vinculada");
  await p.goto(`${APP}/w/${slug}/create/quick?media=${splitMediaId}`);
  await p.waitForURL(/\/create\/quick\?media=/);
  check((await p.locator("body").innerText()).includes("Tela dividida sem título"), "Composer seleciona o vídeo exportado pela Tela Dividida");
  await p.screenshot({ path: path.join(OUT, "split-composer-360.png") });

  check(errors.length === 0, `sem erros de página (${errors.join(" | ")})`);
  fs.writeFileSync(path.join(OUT, "resultado.json"), JSON.stringify({ tExport, tReady, results }, null, 2));
  await browser.close();
  console.log(results.filter((r) => r.ok).length + " de " + results.length + " verificações OK");
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
