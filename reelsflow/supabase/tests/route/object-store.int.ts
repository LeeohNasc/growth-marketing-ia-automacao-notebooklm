// Driver de armazenamento do app (preparação do Cloudflare R2): padrão Supabase inalterado; S3 só com configuração
// completa; pré-assinatura apenas para caminhos de workspaces do usuário. Sem rede (a pré-assinatura é local).
import { describe, expect, it, vi } from "vitest";
import { signReadUrls, storageConfig } from "@/lib/storage/object-store";

const WS = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const S3_ENV = { STORAGE_DRIVER: "s3", S3_ENDPOINT: "https://conta.r2.cloudflarestorage.com", S3_ACCESS_KEY_ID: "AKIDEXEMPLO", S3_SECRET_ACCESS_KEY: "segredo-de-teste" };

function fakeClient(members: string[]) {
  const createSignedUrls = vi.fn(async (paths: string[]) => ({ data: paths.map((p) => ({ path: p, signedUrl: `https://sb/${p}`, error: null })) }));
  return {
    createSignedUrls,
    client: { storage: { from: () => ({ createSignedUrls }) }, from: () => ({ select: async () => ({ data: members.map((workspace_id) => ({ workspace_id })) }) }) },
  };
}

describe("armazenamento do app (R2 preparado, não ligado)", () => {
  it("padrão é Supabase; S3 incompleto ou endpoint inválido continua Supabase", () => {
    expect(storageConfig({})).toEqual({ driver: "supabase" });
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(storageConfig({ STORAGE_DRIVER: "s3", S3_ENDPOINT: "https://x" })).toEqual({ driver: "supabase" });
    expect(storageConfig({ ...S3_ENV, S3_ENDPOINT: "ftp://x" })).toEqual({ driver: "supabase" });
    const c = storageConfig(S3_ENV);
    expect(c.driver).toBe("s3");
    if (c.driver === "s3") expect(c.s3).toMatchObject({ region: "auto", bucket: "media", pathStyle: true });
  });

  it("Supabase: assina pelo cliente do usuário (RLS decide), sem duplicar caminhos", async () => {
    const f = fakeClient([WS]);
    const out = await signReadUrls(f.client as never, [`${WS}/a/original.mp4`, `${WS}/a/original.mp4`], 600, { driver: "supabase" });
    expect(f.createSignedUrls).toHaveBeenCalledWith([`${WS}/a/original.mp4`], 600);
    expect(out.get(`${WS}/a/original.mp4`)).toBe(`https://sb/${WS}/a/original.mp4`);
  });

  it("S3: pré-assina só workspaces do usuário, recusa '..' e limita a validade a 1 h", async () => {
    const f = fakeClient([WS]);
    const cfg = storageConfig(S3_ENV);
    const mine = `${WS}/m1/original.mp4`;
    const out = await signReadUrls(f.client as never, [mine, `${OTHER}/m2/original.mp4`, `${WS}/../${OTHER}/x.mp4`, "sem-prefixo.mp4"], 86400, cfg, new Date("2026-12-26T12:00:00Z"));
    expect([...out.keys()]).toEqual([mine]);
    const u = new URL(out.get(mine)!);
    expect(u.host).toBe("conta.r2.cloudflarestorage.com");
    expect(u.pathname).toBe(`/media/${mine}`);
    expect(u.searchParams.get("X-Amz-Expires")).toBe("3600");
    expect(u.searchParams.get("X-Amz-Signature")).toMatch(/^[0-9a-f]{64}$/);
    expect(u.toString()).not.toContain("segredo-de-teste");
    expect(f.createSignedUrls).not.toHaveBeenCalled();
  });
});
