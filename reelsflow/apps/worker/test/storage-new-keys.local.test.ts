import { mkdtemp, writeFile, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { SupabaseStorage } from "../src/storage";
import { probeStorageKey } from "../../../supabase/functions/_shared/keys";

/**
 * Storage do worker com a chave NOVA (`sb_secret_…`) contra o Supabase LOCAL (CLI). Só roda quando
 * LOCAL_SUPABASE_URL e LOCAL_SB_SECRET estão definidos (fora do CI). Nunca aponta para produção.
 */
const URL = process.env.LOCAL_SUPABASE_URL;
const KEY = process.env.LOCAL_SB_SECRET;
const local = Boolean(URL && KEY && /^http:\/\/(127\.0\.0\.1|localhost)[:/]/.test(URL));

describe.skipIf(!local)("SupabaseStorage com chave secreta nova (Supabase local)", () => {
  it("envia, lista, gera link assinado, baixa, confere existência e remove", async () => {
    const storage = new SupabaseStorage(URL!, KEY!);
    const prefix = `00000000-0000-4000-8000-${Date.now().toString().padStart(12, "0").slice(-12)}`;
    const dir = await mkdtemp(path.join(tmpdir(), "rf-keys-"));
    const src = path.join(dir, "a.jpg");
    await writeFile(src, "conteudo-de-teste");
    const obj = `${prefix}/x/a.jpg`;

    await storage.upload(obj, src, "image/jpeg");
    expect(await storage.exists(obj)).toBe(true);
    expect(await storage.list(`${prefix}/`)).toEqual([obj]);
    const signed = await storage.signedUrl(obj, 60);
    expect(signed).toMatch(/token=/);
    const dest = path.join(dir, "b.jpg");
    await storage.download(obj, dest);
    expect(await readFile(dest, "utf8")).toBe("conteudo-de-teste");
    await storage.remove([obj]);
    expect(await storage.exists(obj)).toBe(false);
  });

  it("chave secreta inválida é recusada (não há acesso implícito)", async () => {
    const storage = new SupabaseStorage(URL!, "sb_secret_chave_inexistente_000000");
    await expect(storage.list("qualquer/")).rejects.toThrow();
  });

  it("teste de autorização contra o Storage real: chave válida → ok; bem formada mas recusada → unauthorized", async () => {
    expect(await probeStorageKey(URL!, KEY!)).toBe("ok");
    expect(await probeStorageKey(URL!, "sb_secret_chave_inexistente_000000")).toBe("unauthorized");
  });
});
