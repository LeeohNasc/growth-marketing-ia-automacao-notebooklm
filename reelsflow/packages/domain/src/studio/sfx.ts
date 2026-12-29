/**
 * Creative Library V2 — efeitos sonoros e biblioteca de músicas (regras puras; prévia e exportação usam as mesmas).
 *
 * Efeitos: 20 ORIGINAIS, sintetizados por `scripts/creative/generate_sfx.py` (sem amostras de terceiros),
 * licença CC0-1.0, servidos como arquivos estáticos em /sfx/<id>.wav (48 kHz mono) — baixados só quando usados.
 *
 * Músicas: a infraestrutura existe, o catálogo está VAZIO. Não há faixas autorizadas ainda; nenhuma faixa é
 * apresentada como disponível. Cada faixa futura precisa de licença registrada (tipo, titular, prova).
 */

export const SFX_LICENSE = { license: "CC0-1.0", author: "Zellon AI (sintetizado por scripts/creative/generate_sfx.py)" } as const;
export const SFX_CATALOG = [
  { id: "click", label: "Clique", category: "interface", durationS: 0.09 },
  { id: "soft_transition", label: "Transição suave", category: "transição", durationS: 0.9 },
  { id: "impact", label: "Impacto", category: "impacto", durationS: 0.9 },
  { id: "pop", label: "Pop", category: "interface", durationS: 0.12 },
  { id: "notification", label: "Notificação", category: "interface", durationS: 0.43 },
  { id: "whoosh", label: "Whoosh", category: "transição", durationS: 0.7 },
  { id: "typing", label: "Digitação", category: "ambiente", durationS: 1.25 },
  { id: "beat", label: "Batida", category: "ritmo", durationS: 0.45 },
  { id: "applause", label: "Aplausos (sintético)", category: "reação", durationS: 2.4 },
  { id: "suspense", label: "Suspense", category: "clima", durationS: 2.0 },
  { id: "laugh", label: "Risada (sintética)", category: "reação", durationS: 1.3 },
  { id: "success", label: "Sucesso", category: "interface", durationS: 0.67 },
  { id: "sparkle", label: "Brilho", category: "clima", durationS: 1.0 },
  { id: "percussion", label: "Percussão", category: "ritmo", durationS: 1.0 },
  { id: "digital", label: "Efeito digital", category: "interface", durationS: 0.5 },
  { id: "slide", label: "Deslize", category: "transição", durationS: 0.45 },
  { id: "reveal", label: "Revelação", category: "clima", durationS: 1.7 },
  { id: "bell", label: "Campainha", category: "interface", durationS: 1.6 },
  { id: "tick_tock", label: "Tic-tac", category: "ritmo", durationS: 2.0 },
  { id: "cinematic_impact", label: "Impacto cinematográfico", category: "impacto", durationS: 2.2 },
] as const;
export type SfxId = (typeof SFX_CATALOG)[number]["id"];
export const SFX_IDS = SFX_CATALOG.map((s) => s.id) as readonly SfxId[];
export const sfxInfo = (id: SfxId) => SFX_CATALOG.find((s) => s.id === id)!;
export const sfxUrl = (id: SfxId) => `/sfx/${id}.wav`;

/** Efeito posicionado na linha do tempo (s absolutos do vídeo final). */
export type StudioSfx = { id: string; sfxId: SfxId; atS: number; volume: number; muted?: boolean };
export const MAX_SFX = 40;
export const MAX_SFX_END_S = 3600;

const num = (v: unknown, d: number) => (typeof v === "number" && Number.isFinite(v) ? v : d);
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const r3 = (v: number) => Math.round(v * 1000) / 1000;

export function normalizeSfxList(raw: unknown): StudioSfx[] {
  const out: StudioSfx[] = [];
  const ids = new Set<string>();
  for (const x of Array.isArray(raw) ? raw : []) {
    if (out.length >= MAX_SFX) break;
    const o = (x && typeof x === "object" ? x : {}) as Partial<StudioSfx>;
    if (typeof o.id !== "string" || !o.id || o.id.length > 64 || ids.has(o.id)) continue;
    if (!(SFX_IDS as readonly string[]).includes(o.sfxId as string)) continue;
    ids.add(o.id);
    out.push({
      id: o.id,
      sfxId: o.sfxId as SfxId,
      atS: r3(clamp(num(o.atS, 0), 0, MAX_SFX_END_S)),
      volume: r3(clamp(num(o.volume, 1), 0, 2)),
      ...(o.muted === true ? { muted: true } : {}),
    });
  }
  return out.sort((a, b) => a.atS - b.atS || a.id.localeCompare(b.id));
}

/** Efeitos audíveis que tocam (ao menos em parte) dentro de [0, totalS). */
export function audibleSfx(list: readonly StudioSfx[] | undefined, totalS: number, trackMuted = false): StudioSfx[] {
  return trackMuted ? [] : (list ?? []).filter((s) => !s.muted && s.volume > 0 && s.atS < totalS);
}

export function addSfx(list: readonly StudioSfx[] | undefined, s: StudioSfx): StudioSfx[] {
  return normalizeSfxList([...(list ?? []), s]);
}
export function updateSfx(list: readonly StudioSfx[] | undefined, id: string, patch: Partial<Omit<StudioSfx, "id">>): StudioSfx[] {
  return normalizeSfxList((list ?? []).map((s) => (s.id === id ? { ...s, ...patch } : s)));
}
export function removeSfx(list: readonly StudioSfx[] | undefined, id: string): StudioSfx[] {
  return (list ?? []).filter((s) => s.id !== id);
}

/* ------------------------------------------------------------------ biblioteca de músicas (infraestrutura) */

export const MUSIC_CATEGORIES = ["motivacional", "cinematografica", "eletronica", "lofi", "instrumental", "emocional", "corporativa", "relaxante", "energetica", "suspense"] as const;
export type MusicCategory = (typeof MUSIC_CATEGORIES)[number];
export const MUSIC_CATEGORY_LABEL: Record<MusicCategory, string> = {
  motivacional: "Motivacional", cinematografica: "Cinematográfica", eletronica: "Eletrônica", lofi: "Lo-fi",
  instrumental: "Instrumental", emocional: "Emocional", corporativa: "Corporativa", relaxante: "Relaxante",
  energetica: "Energética", suspense: "Suspense",
};
export const MAX_CATALOG_TRACKS = 30;
/** Licenças aceitas: obra própria, CC0, ou licença comercial com prova guardada. CC BY exige crédito no vídeo. */
export const MUSIC_LICENSES = ["original", "cc0", "commercial"] as const;
export type MusicLicense = (typeof MUSIC_LICENSES)[number];
export type CatalogTrack = {
  id: string;
  title: string;
  category: MusicCategory;
  durationS: number;
  url: string;
  license: MusicLicense;
  /** titular dos direitos e referência da prova (contrato, termo, nota) — obrigatórios */
  rightsHolder: string;
  proofRef: string;
};

/** Valida o catálogo: faixa sem licença/titular/prova, categoria inválida ou URL externa é recusada. */
export function validateCatalog(raw: unknown): { tracks: CatalogTrack[]; rejected: { id: string; reason: string }[] } {
  const tracks: CatalogTrack[] = [];
  const rejected: { id: string; reason: string }[] = [];
  for (const x of Array.isArray(raw) ? raw : []) {
    const o = (x && typeof x === "object" ? x : {}) as Partial<CatalogTrack>;
    const id = typeof o.id === "string" ? o.id : "?";
    const why =
      tracks.length >= MAX_CATALOG_TRACKS ? "limite de 30 faixas" :
      !/^[a-z0-9-]{1,48}$/.test(id) ? "id inválido" :
      !(MUSIC_CATEGORIES as readonly string[]).includes(o.category as string) ? "categoria inválida" :
      !(MUSIC_LICENSES as readonly string[]).includes(o.license as string) ? "licença ausente ou não aceita" :
      !o.rightsHolder?.trim() || !o.proofRef?.trim() ? "titular ou prova de direitos ausente" :
      typeof o.url !== "string" || !o.url.startsWith("/music/") ? "arquivo fora da hospedagem própria" :
      !(num(o.durationS, 0) > 0) ? "duração inválida" :
      !o.title?.trim() ? "título ausente" : null;
    if (why) rejected.push({ id, reason: why });
    else tracks.push({ id, title: o.title!.trim(), category: o.category!, durationS: r3(num(o.durationS, 0)), url: o.url!, license: o.license!, rightsHolder: o.rightsHolder!.trim(), proofRef: o.proofRef!.trim() });
  }
  return { tracks, rejected };
}

/** Catálogo publicado: vazio até existirem faixas com direitos comprovados. */
export const MUSIC_CATALOG: readonly CatalogTrack[] = [];
