// Edição em massa ponta a ponta: seleciona 3 vídeos na Biblioteca, aplica 1:1 + Cinematic + 1,5× e abre o 1º rascunho.
// CRIA 3 rascunhos no workspace (dados de teste). Uso: S=<scratch> BASE=… [DEMO_EMAIL=…] [SENHA_FILE=…] node edicao-em-massa.cjs
const { chromium, B, fs, S } = require(process.env.S + "/audit-rc2/lib.cjs"); const W="estudio-aurora";
(async()=>{const b=await chromium.launch();const ctx=await b.newContext({viewport:{width:1440,height:900}});const p=await ctx.newPage();
const errs=[];p.on("pageerror",e=>errs.push(String(e).slice(0,200)));
await p.goto(B+"/login");await p.fill("input[type=email]",process.env.DEMO_EMAIL || "demo@exemplo.test");await p.fill("input[type=password]",fs.readFileSync(process.env.SENHA_FILE || S + "/demo/.senha","utf8").trim());
await Promise.all([p.waitForURL(/\/w\//),p.click("button[type=submit]")]);
await p.goto(`${B}/w/${W}/library?view=list`,{waitUntil:"domcontentloaded"});await p.waitForTimeout(3000);
const nomes=process.env.NOMES?process.env.NOMES.split("|"):["Bastidores do ensaio","Tutorial de iluminação","Tour pelo estúdio"];
for (const n of nomes) await p.getByRole("checkbox",{name:`Selecionar ${n}`,exact:true}).first().check();
await p.getByTestId("bulk-edit-open").click();
const dlg=p.getByRole("dialog"); await dlg.getByLabel("Formato").selectOption("1:1"); await dlg.getByLabel("Cor").selectOption("cinematic"); await dlg.getByLabel("Velocidade").selectOption("1.5");
await p.getByTestId("bulk-edit-run").click(); await p.getByTestId("bulk-edit-result").waitFor({timeout:30000});
console.log(await p.getByTestId("bulk-edit-result").innerText());
const href=await p.getByTestId("bulk-edit-result").getByRole("link").first().getAttribute("href");
await p.goto(B+href,{waitUntil:"domcontentloaded"});await p.waitForTimeout(4000);
const tl=p.getByTestId("timeline"); console.log("clip:",await tl.getByRole("button",{name:/^Clipe 1:/}).innerText().catch(()=>"?"));
const cv=await p.getByTestId("studio-preview").boundingBox(); console.log("preview",Math.round(cv.width),Math.round(cv.height));
console.log("errs",JSON.stringify(errs));await b.close();})();
