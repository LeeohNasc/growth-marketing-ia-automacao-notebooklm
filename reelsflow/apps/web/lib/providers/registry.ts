import "server-only";
import { z } from "zod";

/**
 * Registro de Actors permitidos. Só um Actor listado aqui pode ser usado (APIFY_ACTOR_ID fora da lista → desligado),
 * e só com `authorization: "approved"`. Esse campo é alterado por revisão de código, nunca por variável de ambiente:
 * aprovar exige evidência documentada de que a aquisição é autorizada pela plataforma de origem e pelo titular.
 *
 * Situação em 2026-12 (Zellon 5.2 RC1):
 *  - streamers/youtube-video-downloader (Apify Store, mantido pela Apify): baixa vídeos do YouTube por URL. Não há
 *    evidência de autorização do YouTube para esse download; os Termos do YouTube proíbem baixar conteúdo exceto
 *    quando o próprio serviço oferece essa opção. → "unverified": o caminho fica DESLIGADO e a tela oferece o envio
 *    do arquivo original (YouTube Studio → Baixar).
 * Formato de entrada e saída conforme o schema publicado do Actor (input: videos[{url}], storeInKVStore,
 * preferredQuality, preferredFormat, transcriptionAndSubtitle; saída no dataset: id, input, downloadedFileUrl).
 */

export type ProviderActor = {
  name: string;
  ids: string[]; // nome "usuario/actor" e ID interno aceitos em APIFY_ACTOR_ID
  sources: ("youtube")[];
  authorization: "approved" | "unverified";
  evidence: string;
  input: (url: string) => unknown;
  parse: (item: unknown) => { videoId: string | null; fileUrl: string | null };
};

const StreamersItem = z.object({
  id: z.string().nullish(),
  input: z.string().nullish(),
  downloadedFileUrl: z.string().nullish(),
}).passthrough();

export const PROVIDER_ACTORS: ProviderActor[] = [
  {
    name: "streamers/youtube-video-downloader",
    ids: ["streamers/youtube-video-downloader", "streamers~youtube-video-downloader", "UUhJDfKJT2SsXdclR"],
    sources: ["youtube"],
    authorization: "unverified",
    evidence: "Sem autorização comprovada do YouTube/titulares para download automatizado (Termos do YouTube).",
    input: (url) => ({ videos: [{ url }], storeInKVStore: true, preferredQuality: "480p", preferredFormat: "mp4", transcriptionAndSubtitle: "NONE" }),
    parse: (item) => {
      const r = StreamersItem.safeParse(item);
      if (!r.success) return { videoId: null, fileUrl: null };
      return { videoId: r.data.id ?? null, fileUrl: r.data.downloadedFileUrl ?? null };
    },
  },
];

export function findActor(id: string | undefined): ProviderActor | null {
  if (!id) return null;
  return PROVIDER_ACTORS.find((a) => a.ids.includes(id.trim())) ?? null;
}

/** Só nos testes automatizados (NODE_ENV=test): permite simular um Actor aprovado contra a API SIMULADA. */
export function authorizationOf(a: ProviderActor): "approved" | "unverified" {
  if (process.env.NODE_ENV === "test" && process.env.APIFY_TEST_APPROVE === a.name) return "approved";
  return a.authorization;
}
