// P1 da V2.0: vídeo exportado pelo Studio → Composer → Agendar → job na Fila (Supabase LOCAL, dados fictícios).
// Agenda para daqui a 3 dias (o worker não publica) e cancela o job no fim. Nada sai da máquina.
// uso: LOCAL_DB_URL=… APP=… UX_EMAIL=… UX_SENHA=… node scripts/ux/studio-composer-fila.cjs
const { chromium } = require("playwright");
const { execFileSync } = require("node:child_process");

const DB = process.env.LOCAL_DB_URL;
if (!DB || !/@(127\.0\.0\.1|localhost):/.test(DB)) throw new Error("LOCAL_DB_URL ausente ou não local");
const { APP, UX_EMAIL, UX_SENHA } = process.env;
const sql = (q) => execFileSync("psql", [DB, "-XAtc", q]).toString().trim();
const results = [];
const check = (ok, msg) => (results.push(!!ok), console.log(ok ? "✓" : "✗", msg));

(async () => {
  sql("delete from public.auth_rate_limits");
  const slug = sql(`select w.slug from public.workspaces w join public.workspace_members m on m.workspace_id = w.id join auth.users u on u.id = m.user_id where u.email = '${UX_EMAIL}' limit 1`);
  // vídeo exportado pelo Studio, já analisado pelo worker (gerado pelo roteiro studio-homolog.cjs)
  const media = sql(`select p.rendered_media_id from public.studio_projects p join public.media_assets m on m.id = p.rendered_media_id
                      where m.status = 'ready' and p.render_status = 'ready' order by p.rendered_at desc limit 1`);
  check(media, `vídeo do Studio pronto na Biblioteca: ${media}`);
  const account = sql(`select a.display_name||'|'||a.id from public.social_accounts a join public.workspaces w on w.id = a.workspace_id
                        where w.slug = '${slug}' and a.platform = 'instagram' and a.status = 'active' limit 1`).split("|");
  const day = sql("select to_char((now() at time zone 'America/Sao_Paulo')::date + 3, 'YYYY-MM-DD')");
  const jobsBefore = sql(`select count(*) from public.publication_jobs where media_asset_id = '${media}'`);

  const b = await chromium.launch();
  const p = await (await b.newContext({ viewport: { width: 1440, height: 900 }, locale: "pt-BR", timezoneId: "America/Sao_Paulo" })).newPage();
  const errors = [];
  p.on("pageerror", (e) => errors.push(String(e)));
  await p.goto(APP + "/login");
  await p.getByLabel("E-mail").fill(UX_EMAIL);
  await p.getByLabel("Senha").fill(UX_SENHA);
  await p.getByRole("button", { name: "Entrar" }).click();
  await p.waitForURL(/\/w\//);

  await p.goto(`${APP}/w/${slug}/create/quick?media=${media}`);
  await p.waitForLoadState("networkidle");
  await p.getByLabel("Texto da publicação").fill("Teste local do Studio → Fila #criaflow");
  await p.locator('input[type="date"]').fill(day);
  await p.locator('input[type="time"]').fill("10:00");
  await p.getByRole("radiogroup", { name: "Conta" }).getByRole("radio").filter({ hasText: account[0] }).first().check({ force: true })
    .catch(() => p.locator(`input[name="account"][value="${account[1]}"]`).check({ force: true }));
  await p.getByRole("button", { name: "Agendar" }).first().click();
  const ok = await p.waitForFunction(() => /agendad/i.test(document.body.innerText) && !/Agendando…/.test(document.body.innerText), null, { timeout: 30_000 }).then(() => true, () => false);
  check(ok, "Composer confirma o agendamento");
  const job = sql(`select j.id||'|'||j.status||'|'||to_char(j.scheduled_at at time zone 'America/Sao_Paulo','YYYY-MM-DD HH24:MI')||'|'||a.platform||'|'||coalesce(j.caption_override, (select caption from public.campaigns c where c.id = j.campaign_id), '')
                     from public.publication_jobs j join public.social_accounts a on a.id = j.social_account_id
                    where j.media_asset_id = '${media}' order by j.created_at desc limit 1`).split("|");
  check(job[0] && Number(sql(`select count(*) from public.publication_jobs where media_asset_id = '${media}'`)) === Number(jobsBefore) + 1, `job criado na Fila: ${job[1]} · ${job[2]} · ${job[3]}`);
  check(["scheduled", "queued"].includes(job[1]) && job[2] === `${day} 10:00` && job[3] === "instagram", "status, horário (fuso do workspace) e conta corretos");

  // idempotência: agendar de novo o mesmo vídeo/conta/horário não duplica
  await p.reload();
  await p.waitForLoadState("networkidle");
  await p.getByLabel("Texto da publicação").fill("Teste local do Studio → Fila #criaflow");
  await p.locator('input[type="date"]').fill(day);
  await p.locator('input[type="time"]').fill("10:00");
  await p.locator(`input[name="account"][value="${account[1]}"]`).check({ force: true }).catch(() => {});
  await p.getByRole("button", { name: "Agendar" }).first().click();
  await p.waitForTimeout(4000);
  check(sql(`select count(*) from public.publication_jobs where media_asset_id = '${media}' and status <> 'cancelled'`) === String(Number(jobsBefore) + 1), "agendar de novo não duplica o job");

  // Fila mostra o job
  await p.goto(`${APP}/w/${slug}/queue`);
  await p.waitForLoadState("networkidle");
  check(errors.length === 0, `sem erros de JavaScript (${errors.length})`);
  await p.screenshot({ path: "/tmp/claude-0/-home-user-growth-marketing-ia-automacao-notebooklm/0ccddd66-3cc7-5db3-af24-921b748f0000/scratchpad/rc/fila.png" });

  sql(`update public.publication_jobs set status = 'cancelled' where id = '${job[0]}'`); // limpeza local
  await b.close();
  const bad = results.filter((x) => !x).length;
  console.log(`\n${results.length - bad} de ${results.length} verificações OK`);
  process.exit(bad ? 1 : 0);
})().catch((e) => (console.error(e), process.exit(2)));
