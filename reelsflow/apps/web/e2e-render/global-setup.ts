import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { build } from "esbuild";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/**
 * Compila app/globals.css com o mesmo plugin do build do Next (postcss.config.mjs → @tailwindcss/postcss),
 * com base no app web, então a varredura de classes é a mesma do build. O `postcss` é o que o próprio plugin
 * usa (dependência dele), resolvido a partir do pacote do plugin para não exigir dependência nova.
 */
async function compileAppCss(web: string): Promise<string> {
  const req = createRequire(path.join(web, "package.json"));
  const pluginPath = req.resolve("@tailwindcss/postcss");
  type Postcss = (plugins: unknown[]) => { process: (css: string, o: { from: string }) => Promise<{ css: string }> };
  const postcss = (await import(createRequire(pluginPath).resolve("postcss"))).default as Postcss;
  const tailwind = (await import(pluginPath)).default as (o: { base: string }) => unknown;
  const from = path.join(web, "app", "globals.css");
  const out = await postcss([tailwind({ base: web })]).process(readFileSync(from, "utf8"), { from });
  return out.css;
}

/** Gera as mídias de teste com ffmpeg (nada é baixado da internet) e empacota o harness. */
export default async function setup() {
  const site = path.join(__dirname, "site");
  const fx = path.join(site, "fixtures");
  mkdirSync(fx, { recursive: true });
  const ff = (...args: string[]) => execFileSync("ffmpeg", ["-v", "error", "-y", ...args]);
  // avatar vermelho com círculo claro; fotos com padrões coloridos
  ff("-f", "lavfi", "-i", "color=c=0xd62828:s=400x400,drawbox=x=120:y=120:w=160:h=160:color=0xfcbf49:t=fill", "-frames:v", "1", path.join(fx, "avatar.png"));
  ff("-f", "lavfi", "-i", "testsrc2=size=1600x1200", "-frames:v", "1", "-q:v", "2", path.join(fx, "photo1.jpg"));
  ff("-f", "lavfi", "-i", "smptebars=size=900x1600", "-frames:v", "1", "-q:v", "2", path.join(fx, "photo2.jpg"));
  ff("-f", "lavfi", "-i", "color=c=0x1d3557:s=600x200,drawbox=x=0:y=0:w=200:h=200:color=0xe63946:t=fill", "-frames:v", "1", path.join(fx, "logo.png"));
  // vídeo horizontal com áudio AAC estéreo 48 kHz (4 s, 30 fps), vertical sem áudio, HEVC e corrompido
  ff("-f", "lavfi", "-i", "testsrc2=size=1920x1080:rate=30", "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000", "-t", "4",
     "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-ac", "2", "-ar", "48000", "-shortest", "-movflags", "+faststart", path.join(fx, "source.mp4"));
  ff("-f", "lavfi", "-i", "testsrc=size=1080x1920:rate=30", "-t", "3", "-c:v", "libx264", "-pix_fmt", "yuv420p", path.join(fx, "vertical-noaudio.mp4"));
  ff("-f", "lavfi", "-i", "testsrc2=size=640x360:rate=30", "-t", "2", "-c:v", "libx265", "-tag:v", "hvc1", "-x265-params", "log-level=error", path.join(fx, "hevc.mov"));
  writeFileSync(path.join(fx, "corrupt.mp4"), randomBytes(200_000));
  // Tela Dividida: cores sólidas distintas (para conferir posição por pixel) e tons distintos (para
  // conferir qual áudio entrou): superior 1920×1080 30 fps 6 s 440 Hz; inferior 720×1280 24 fps 4 s 880 Hz;
  // podcast 44,1 kHz mono 5 s 660 Hz (testa reamostragem); sem áudio 3 s.
  const solid = (color: string, size: string, rate: number) => `color=c=${color}:s=${size}:rate=${rate},drawbox=x=0:y=0:w=iw/6:h=ih/6:color=white:t=fill`;
  ff("-f", "lavfi", "-i", solid("0xd62828", "1920x1080", 30), "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000", "-t", "6",
     "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-ac", "2", "-ar", "48000", "-shortest", "-movflags", "+faststart", path.join(fx, "split-top.mp4"));
  ff("-f", "lavfi", "-i", solid("0x1d4ed8", "720x1280", 24), "-f", "lavfi", "-i", "sine=frequency=880:sample_rate=48000", "-t", "4",
     "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-ac", "2", "-ar", "48000", "-shortest", "-movflags", "+faststart", path.join(fx, "split-bottom.mp4"));
  ff("-f", "lavfi", "-i", solid("0x15803d", "1280x720", 25), "-f", "lavfi", "-i", "sine=frequency=660:sample_rate=44100", "-t", "5",
     "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-ac", "1", "-ar", "44100", "-shortest", path.join(fx, "split-podcast-44k.mp4"));
  ff("-f", "lavfi", "-i", solid("0xf59e0b", "1080x1080", 30), "-t", "3", "-c:v", "libx264", "-pix_fmt", "yuv420p", path.join(fx, "split-noaudio.mp4"));
  // Studio Pro M2 (normalização): tom de 1 kHz baixo (-34 dBFS) e alto (-3 dBFS), 3 s, AAC 48 kHz estéreo.
  for (const [name, amp, color] of [["tone-quiet", 0.02, "0x334155"], ["tone-loud", 0.7, "0x7c3aed"]] as const) {
    ff("-f", "lavfi", "-i", `color=c=${color}:s=720x1280:rate=30`, "-f", "lavfi", "-i", `aevalsrc=${amp}*sin(2*PI*1000*t):s=48000`, "-t", "3",
       "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "192k", "-ac", "2", "-ar", "48000", "-shortest", path.join(fx, `${name}.mp4`));
  }
  // Música só de áudio (migration 28): MP3 44,1 kHz com etiqueta ID3 e M4A AAC 48 kHz, 6 s, 550 Hz.
  ff("-f", "lavfi", "-i", "sine=frequency=550:sample_rate=44100", "-t", "6", "-c:a", "libmp3lame", "-b:a", "128k", "-metadata", "title=Trilha", path.join(fx, "music.mp3"));
  ff("-f", "lavfi", "-i", "sine=frequency=550:sample_rate=48000", "-t", "6", "-c:a", "aac", "-ac", "2", path.join(fx, "music.m4a"));


  await build({
    entryPoints: [path.join(__dirname, "harness.ts")],
    outfile: path.join(site, "harness.js"),
    bundle: true,
    format: "esm",
    platform: "browser",
    target: "es2022",
    logLevel: "error",
  });
  writeFileSync(path.join(site, "index.html"), `<!doctype html><html><head><meta charset="utf-8"></head><body><script type="module" src="/harness.js"></script></body></html>`);

  // Editor REAL montado fora do Next: só cliente Supabase, next/link e server actions são trocados.
  const web = path.join(__dirname, "..");
  await build({
    entryPoints: [path.join(__dirname, "editor-harness.tsx")],
    outfile: path.join(site, "editor.js"),
    bundle: true,
    format: "esm",
    platform: "browser",
    target: "es2022",
    jsx: "automatic",
    logLevel: "error",
    define: { "process.env.NODE_ENV": '"production"' },
    plugins: [
      {
        name: "harness-aliases",
        setup(b) {
          b.onResolve({ filter: /^@\/lib\/supabase\/client$/ }, () => ({ path: path.join(__dirname, "fake-supabase.ts") }));
          b.onResolve({ filter: /^next\/link$/ }, () => ({ path: path.join(__dirname, "stubs.tsx") }));
          b.onResolve({ filter: /\/actions$/ }, (a) => (a.importer.includes("create/editorial") ? { path: path.join(__dirname, "stubs.tsx") } : undefined));
          b.onResolve({ filter: /^@\// }, async (a) => b.resolve("./" + a.path.slice(2), { resolveDir: web, kind: a.kind }));
        },
      },
    ],
  });
  // CSS do próprio app compilado AGORA a partir de app/globals.css (o mesmo plugin @tailwindcss/postcss do
  // build do Next, varrendo as mesmas fontes). Antes o CSS era copiado de .next/static: sem `next build`
  // (ou com só `next dev`, que grava em .next/dev) o app.css saía vazio em silêncio, o editor ficava sem
  // nenhum estilo, a página rolava ~3.200 px e os testes de layout falhavam como se o produto tivesse quebrado;
  // com um build antigo, mediam o CSS de outra versão.
  const css = await compileAppCss(web);
  // Guarda: sem as utilidades de layout que os testes medem, a falha seria enganosa. Pare com a causa.
  for (const needle of [".md\\:flex-1", ".lg\\:block", ".max-md\\:sticky", "--background"]) {
    if (!css.includes(needle)) throw new Error(`app.css do harness sem "${needle}": a compilação do Tailwind não gerou o CSS do app.`);
  }
  writeFileSync(path.join(site, "app.css"), css);
  // Mesma "casca" do app (app/w/[workspace]/layout.tsx): barra lateral com a largura real, barra superior
  // de 3.75rem (desktop) ou cabeçalho h-14 (abaixo de lg), <main id="conteudo"> com os mesmos respiros e a
  // barra inferior fixa do celular. O StudioShell REAL envolve o editor (montado em editor-harness.tsx).
  writeFileSync(
    path.join(site, "editor.html"),
    `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/app.css"></head>
<body class="bg-background text-foreground antialiased">
<div class="flex min-h-dvh">
  <aside class="cf-sidebar relative z-40 hidden w-[var(--sidebar-width)] shrink-0 lg:block"><div class="sticky top-0 flex h-dvh flex-col"><div class="flex h-[3.75rem] shrink-0 items-center pl-4 pr-4 font-semibold">Zellon AI</div></div></aside>
  <div class="flex min-w-0 flex-1 flex-col">
    <header class="sticky top-0 z-30 hidden h-[3.75rem] items-center gap-3 border-b bg-background/85 px-7 backdrop-blur-md lg:flex"><span class="text-sm">Workspace</span></header>
    <header class="sticky top-0 z-30 flex h-14 items-center gap-2 border-b bg-background/85 px-4 backdrop-blur-md sm:px-6 lg:hidden"><span class="text-sm">Zellon AI</span></header>
    <main id="conteudo" class="flex-1 px-4 pb-28 pt-6 sm:px-6 lg:pb-12 lg:pl-7 lg:pr-4 lg:pt-5"><div id="root" class="contents"></div></main>
    <nav class="fixed inset-x-0 bottom-0 z-40 grid h-16 grid-cols-5 items-center border-t bg-background/95 px-1 pt-1.5 backdrop-blur-md lg:hidden" aria-label="Barra inferior"></nav>
  </div>
</div>
<script type="module" src="/editor.js"></script></body></html>`,
  );
}
