// 5.2 RC2 · Importação automática do YouTube (Apify) DESCONTINUADA.
// Garante que nenhuma chamada à Apify pode ocorrer: rotas antigas respondem 410 sem rede/banco, e o código do app
// não referencia o host da Apify, o código arquivado nem variáveis APIFY_*.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

const WEB = join(__dirname, "../../../apps/web");
function files(dir: string, out: string[] = []): string[] {
  for (const n of readdirSync(dir)) {
    if (n === "node_modules" || n === ".next" || n.startsWith(".")) continue;
    const p = join(dir, n);
    if (statSync(p).isDirectory()) files(p, out);
    else if (/\.(ts|tsx|js|mjs|cjs|json)$/.test(n) && !n.endsWith(".tsbuildinfo")) out.push(p);
  }
  return out;
}

afterEach(() => vi.restoreAllMocks());

describe("Apify descontinuada", () => {
  it("rotas antigas respondem 410 sem fazer nenhuma requisição externa", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    Object.assign(process.env, { APIFY_ENABLED: "true", APIFY_API_TOKEN: "x", APIFY_ACTOR_ID: "streamers/youtube-video-downloader" });
    const provider = await import("@/app/api/media/provider/route");
    const hook = await import("@/app/api/integrations/apify/webhook/route");
    for (let i = 0; i < 4; i++) {
      const r = await provider.POST();
      expect(r.status).toBe(410);
      expect(await r.json()).toMatchObject({ code: "discontinued", available: false });
    }
    expect((await hook.POST()).status).toBe(410);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("o app não contém cliente Apify, host da Apify, variáveis APIFY_* nem import do código arquivado", () => {
    const hits: string[] = [];
    for (const f of files(WEB)) {
      const s = readFileSync(f, "utf8");
      if (/api\.apify\.com|APIFY_[A-Z_]+|archive\/apify|lib\/providers\/|provider-import|startRun\(/.test(s)) hits.push(f.slice(WEB.length));
    }
    expect(hits).toEqual([]);
  });

  it("componentes de interface da Apify não existem mais", () => {
    const ui = files(join(WEB, "app")).concat(files(join(WEB, "components")));
    const hits = ui.filter((f) => /Importar vídeo|Importação automática|provider-start|provider-unavailable/.test(readFileSync(f, "utf8")));
    expect(hits).toEqual([]);
  });
});
