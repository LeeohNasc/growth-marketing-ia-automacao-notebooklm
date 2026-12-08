import { ZERNIO_SOCIAL_PLATFORMS, type ZernioAccount, type ZernioClient, type ZernioPlatform } from "./client";

/**
 * Conexão de redes sociais pelo próprio cliente, via fluxo de autorização hospedado pela Zernio.
 *
 * Regra de segurança central: o perfil da Zernio é SEMPRE derivado do workspace no servidor
 * (`externalId = workspace.id`), e as contas a vincular são lidas da própria Zernio para esse perfil.
 * Nada que venha do navegador (profileId, accountId, username na volta do OAuth) decide o vínculo:
 * assim um workspace nunca consegue anexar contas de outro cliente.
 */

export type ConnectWorkspace = { id: string; name: string };
export type LinkInput = { accountId: string; profileId: string; platform: ZernioPlatform; username: string; displayName: string; avatarUrl: string | null };

export function isZernioPlatform(p: unknown): p is ZernioPlatform {
  return typeof p === "string" && (ZERNIO_SOCIAL_PLATFORMS as readonly string[]).includes(p);
}

/** Etapa 1: garante o perfil do workspace e devolve o link de autorização da rede escolhida. */
export async function startZernioConnect(
  zernio: Pick<ZernioClient, "ensureProfile" | "getConnectUrl">,
  input: { workspace: ConnectWorkspace; platform: string; redirectUrl: string },
): Promise<{ authUrl: string; profileId: string }> {
  if (!isZernioPlatform(input.platform)) throw new Error("unsupported_platform");
  const { profile } = await zernio.ensureProfile({
    externalId: input.workspace.id,
    name: input.workspace.name.slice(0, 100) || "Workspace",
    description: "Workspace do Zellon AI",
  });
  const { authUrl } = await zernio.getConnectUrl(input.platform, profile._id, { redirectUrl: input.redirectUrl });
  const url = new URL(authUrl);
  if (url.protocol !== "https:") throw new Error("insecure_auth_url");
  return { authUrl: url.toString(), profileId: profile._id };
}

const idOf = (v: string | { _id: string }) => (typeof v === "string" ? v : v._id);

/**
 * Etapa 2 (na volta do OAuth): lê da Zernio as contas do perfil DESTE workspace e vincula as ativas das
 * redes suportadas. Idempotente: vincular de novo só atualiza nome/foto e reativa a conta.
 */
export async function finalizeZernioConnect(
  zernio: Pick<ZernioClient, "listProfiles" | "listAccounts">,
  input: { workspace: ConnectWorkspace; link: (a: LinkInput) => Promise<string> },
): Promise<{ linked: Array<{ id: string; platform: ZernioPlatform; username: string }>; skipped: number; profileFound: boolean }> {
  const profile = (await zernio.listProfiles({ externalId: input.workspace.id })).find((p) => p.externalId === input.workspace.id);
  if (!profile) return { linked: [], skipped: 0, profileFound: false };
  const accounts: ZernioAccount[] = await zernio.listAccounts(profile._id);
  const linked: Array<{ id: string; platform: ZernioPlatform; username: string }> = [];
  let skipped = 0;
  for (const a of accounts) {
    // Defesa extra: a conta tem de pertencer ao perfil deste workspace e ser de rede suportada.
    if (idOf(a.profileId) !== profile._id || !isZernioPlatform(a.platform) || a.isActive === false) {
      skipped++;
      continue;
    }
    const username = (a.username ?? "").replace(/^@/, "");
    const id = await input.link({
      accountId: a._id,
      profileId: profile._id,
      platform: a.platform,
      username,
      displayName: a.displayName ?? (username ? `@${username}` : a.platform),
      avatarUrl: a.profilePicture ?? null,
    });
    linked.push({ id, platform: a.platform, username });
  }
  return { linked, skipped, profileFound: true };
}
