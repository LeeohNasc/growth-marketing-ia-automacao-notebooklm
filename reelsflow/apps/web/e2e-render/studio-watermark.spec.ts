import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import { watermarkRect } from "@reelsflow/domain";

/**
 * Studio Pro — marca d'água no ARQUIVO FINAL (renderização real no Chromium + ffmpeg).
 * Posição = watermarkRect (mesma função da prévia); opacidade = mistura linear sobre o quadro sem marca.
 */
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(__dirname, "..", "test-results", "studio-samples");
mkdirSync(OUT, { recursive: true });
const ID = "00000000-0000-4000-8000-00000000000a";
const WM = "00000000-0000-4000-8000-0000000000ff";
const URLS = { [ID]: "/fixtures/split-top.mp4" };
const TOL = 12;
type R = { data?: string; width?: number; height?: number; error?: string; message?: string };
type RFWin = { rf: { studio: (...a: unknown[]) => Promise<R> } };

function pixel(f: string, t: number, x: number, y: number): [number, number, number] {
  const raw = execFileSync("ffmpeg", ["-v", "error", "-ss", String(t), "-i", f, "-frames:v", "1", "-vf", `crop=8:8:${x - 4}:${y - 4}`, "-f", "rawvideo", "-pix_fmt", "rgb24", "-"]);
  const sum = [0, 0, 0];
  for (let i = 0; i < raw.length; i += 3) for (let c = 0; c < 3; c++) sum[c]! += raw[i + c]!;
  return sum.map((v) => Math.round(v / (raw.length / 3))) as [number, number, number];
}
const dmax = (a: number[], b: number[]) => Math.max(...a.map((v, i) => Math.abs(v - b[i]!)));

test("marca d'água: canto, tamanho e opacidade no MP4 iguais à função da prévia", async ({ page }) => {
  test.setTimeout(180_000);
  await page.goto("/");
  await page.waitForFunction(() => Boolean((window as unknown as Partial<RFWin>).rf));
  const clip = { id: "a", mediaId: ID, sourceDurationS: 6, inS: 1, outS: 2 };
  const run = async (name: string, watermark: unknown) => {
    const cfg = { version: 1, clips: [clip], music: null, ...(watermark ? { watermark } : {}) };
    const r = await page.evaluate(([c, u, w]) => (window as unknown as RFWin).rf.studio(c, u, { resolution: 1280, watermarkColor: w ? "#ff0000" : undefined }), [cfg, URLS, Boolean(watermark)] as const);
    expect(r.error, r.message).toBeUndefined();
    const f = path.join(OUT, `studio-watermark-${name}.mp4`);
    writeFileSync(f, Buffer.from(r.data!, "base64"));
    return { f, W: r.width!, H: r.height! };
  };
  const base = await run("none", null);
  const full = await run("br-100", { mediaId: WM, position: "br", size: 0.2, opacity: 1 });
  const half = await run("tl-50", { mediaId: WM, position: "tl", size: 0.2, opacity: 0.5 });
  const rows: string[] = [];
  const img = { width: 200, height: 100 };

  const rb = watermarkRect({ position: "br", size: 0.2 }, img, full.W, full.H)!;
  const cb = [rb.x + rb.w / 2, rb.y + rb.h / 2] as const;
  const gotFull = pixel(full.f, 0.5, cb[0], cb[1]);
  rows.push(`br 100% rect=${JSON.stringify(rb)} centro=${gotFull}`);
  expect(dmax(gotFull, [255, 0, 0])).toBeLessThanOrEqual(TOL + 8);
  // fora do retângulo (canto oposto) o quadro é o original
  const outside = pixel(full.f, 0.5, 40, 40);
  expect(dmax(outside, pixel(base.f, 0.5, 40, 40))).toBeLessThanOrEqual(TOL);
  // logo depois da borda do retângulo também
  expect(dmax(pixel(full.f, 0.5, rb.x - 10, cb[1]), pixel(base.f, 0.5, rb.x - 10, cb[1]))).toBeLessThanOrEqual(TOL);

  const rt = watermarkRect({ position: "tl", size: 0.2 }, img, half.W, half.H)!;
  const ct = [rt.x + rt.w / 2, rt.y + rt.h / 2] as const;
  const ref = pixel(base.f, 0.5, ct[0], ct[1]);
  const want = ref.map((v, i) => Math.round(0.5 * v + 0.5 * [255, 0, 0][i]!));
  const gotHalf = pixel(half.f, 0.5, ct[0], ct[1]);
  rows.push(`tl 50% rect=${JSON.stringify(rt)} ref=${ref} esperado=${want} exportado=${gotHalf}`);
  expect(dmax(gotHalf, want)).toBeLessThanOrEqual(TOL);
  writeFileSync(path.join(OUT, "studio-watermark.txt"), rows.join("\n") + "\n");
});

test("RC3 — imagem livre só no intervalo escolhido, centro rotacionado",async({page})=>{
  await page.goto("/");
  await page.waitForFunction(()=>Boolean((window as unknown as Partial<RFWin>).rf));
  const cfg={version:1,clips:[{id:"a",mediaId:ID,sourceDurationS:6,inS:0,outS:2}],music:null,
    watermark:{mediaId:WM,position:"br",size:.35,opacity:1,free:true,x:.5,y:.5,rotation:30,startS:.5,endS:1.5}};
  const r=await page.evaluate(([c,u])=>(window as unknown as RFWin).rf.studio(c,u,{resolution:1280,watermarkColor:"#00ff00"}),[cfg,URLS] as const);
  expect(r.error,r.message).toBeUndefined();
  const f=path.join(OUT,"studio-rc3-free-image.mp4");writeFileSync(f,Buffer.from(r.data!,"base64"));
  const x=r.width!/2,y=r.height!/2;
  expect(pixel(f,1,x,y)[1]).toBeGreaterThan(200);
  expect(pixel(f,.2,x,y)[1]).toBeLessThan(90);
  expect(pixel(f,1.7,x,y)[1]).toBeLessThan(90);
});
