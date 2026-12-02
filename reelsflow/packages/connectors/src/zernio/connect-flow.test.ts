import { describe, expect, it } from "vitest";
import { finalizeZernioConnect, isZernioPlatform, startZernioConnect, type LinkInput } from "./connect-flow";

const WS = { id: "11111111-1111-1111-1111-111111111111", name: "Estúdio Aurora" };
const PROFILE = "aaaaaaaaaaaaaaaaaaaaaaaa";
const OTHER_PROFILE = "bbbbbbbbbbbbbbbbbbbbbbbb";

function fakeZernio(opts: { authUrl?: string; profiles?: Array<{ _id: string; name: string; externalId?: string }>; accounts?: unknown[] } = {}) {
  const calls: string[] = [];
  return {
    calls,
    async ensureProfile(input: { externalId: string; name: string }) {
      calls.push(`ensureProfile:${input.externalId}`);
      return { profile: { _id: PROFILE, name: input.name, externalId: input.externalId }, created: false };
    },
    async getConnectUrl(platform: string, profileId: string, o: { redirectUrl?: string } = {}) {
      calls.push(`getConnectUrl:${platform}:${profileId}:${o.redirectUrl}`);
      return { authUrl: opts.authUrl ?? "https://zernio.com/connect/abc?state=xyz" };
    },
    async listProfiles(f: { externalId?: string } = {}) {
      calls.push(`listProfiles:${f.externalId}`);
      return (opts.profiles ?? [{ _id: PROFILE, name: WS.name, externalId: WS.id }]).filter((p) => !f.externalId || p.externalId === f.externalId);
    },
    async listAccounts(profileId?: string) {
      calls.push(`listAccounts:${profileId}`);
      return (opts.accounts ?? []) as never;
    },
  };
}

describe("conexão de redes pelo próprio cliente (Zernio)", () => {
  it("só aceita as redes suportadas", () => {
    for (const p of ["instagram", "facebook", "tiktok", "youtube"]) expect(isZernioPlatform(p)).toBe(true);
    for (const p of ["mock", "twitter", "", null, "instagram "]) expect(isZernioPlatform(p)).toBe(false);
  });

  it("início: perfil derivado do workspace (externalId) e link https da rede escolhida", async () => {
    const z = fakeZernio();
    const r = await startZernioConnect(z, { workspace: WS, platform: "tiktok", redirectUrl: "https://app.example/w/aurora/accounts?zernio=retorno" });
    expect(r).toEqual({ authUrl: "https://zernio.com/connect/abc?state=xyz", profileId: PROFILE });
    expect(z.calls).toEqual([`ensureProfile:${WS.id}`, `getConnectUrl:tiktok:${PROFILE}:https://app.example/w/aurora/accounts?zernio=retorno`]);
  });

  it("início: recusa rede não suportada e link sem https", async () => {
    await expect(startZernioConnect(fakeZernio(), { workspace: WS, platform: "mock", redirectUrl: "https://x" })).rejects.toThrow("unsupported_platform");
    await expect(startZernioConnect(fakeZernio({ authUrl: "http://zernio.com/x" }), { workspace: WS, platform: "instagram", redirectUrl: "https://x" })).rejects.toThrow("insecure_auth_url");
    await expect(startZernioConnect(fakeZernio({ authUrl: "javascript:alert(1)" }), { workspace: WS, platform: "instagram", redirectUrl: "https://x" })).rejects.toThrow();
  });

  it("volta: vincula só contas ativas, de redes suportadas e do perfil DESTE workspace", async () => {
    const z = fakeZernio({
      accounts: [
        { _id: "c1".padEnd(24, "0"), platform: "instagram", profileId: PROFILE, username: "@aurora.cafe", displayName: "Aurora Café", profilePicture: "https://img/x.jpg" },
        { _id: "c2".padEnd(24, "0"), platform: "tiktok", profileId: { _id: PROFILE }, username: "auroracafe" },
        { _id: "c3".padEnd(24, "0"), platform: "instagram", profileId: OTHER_PROFILE, username: "outro-cliente" },
        { _id: "c4".padEnd(24, "0"), platform: "snapchat", profileId: PROFILE, username: "snap" },
        { _id: "c5".padEnd(24, "0"), platform: "youtube", profileId: PROFILE, username: "inativa", isActive: false },
      ],
    });
    const linked: LinkInput[] = [];
    const r = await finalizeZernioConnect(z, { workspace: WS, link: async (a) => (linked.push(a), `row-${a.accountId}`) });
    expect(r.profileFound).toBe(true);
    expect(r.skipped).toBe(3);
    expect(linked).toEqual([
      { accountId: "c1".padEnd(24, "0"), profileId: PROFILE, platform: "instagram", username: "aurora.cafe", displayName: "Aurora Café", avatarUrl: "https://img/x.jpg" },
      { accountId: "c2".padEnd(24, "0"), profileId: PROFILE, platform: "tiktok", username: "auroracafe", displayName: "@auroracafe", avatarUrl: null },
    ]);
    expect(z.calls).toEqual([`listProfiles:${WS.id}`, `listAccounts:${PROFILE}`]);
  });

  it("volta sem perfil do workspace: não vincula nada (nem consulta contas)", async () => {
    const z = fakeZernio({ profiles: [{ _id: OTHER_PROFILE, name: "Outro", externalId: "outro-workspace" }] });
    const r = await finalizeZernioConnect(z, { workspace: WS, link: async () => "x" });
    expect(r).toEqual({ linked: [], skipped: 0, profileFound: false });
    expect(z.calls).toEqual([`listProfiles:${WS.id}`]);
  });
});
