/** Stubs de módulos do Next para montar o editor fora do Next (somente testes). */
import type { AnchorHTMLAttributes } from "react";
export default function Link({ href, ...rest }: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) {
  return <a href={href} {...rest} />;
}
export async function createCardAction() {}
export async function duplicateCardAction() {}
export async function deleteCardAction() {}
export async function duplicateStudioAction() {}
export async function deleteStudioAction() {}
export async function getPlaybackUrlAction(_slug: string, id: string) { return `/fixtures/${id}`; }
export async function getPlaybackAction(_slug: string, id: string) { return { url: `/fixtures/${id}`, reason: "ok" as const }; }
