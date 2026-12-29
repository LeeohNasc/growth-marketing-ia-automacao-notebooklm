/**
 * Creative Productivity V5.0 — busca da biblioteca sem acento e tags.
 * foldText é a MESMA tabela da função app.fold_text (migration 73); o teste de banco confere as duas.
 */
const FROM = "ÁÀÂÃÄÅáàâãäåÉÈÊËéèêëÍÌÎÏíìîïÓÒÔÕÖóòôõöÚÙÛÜúùûüÇçÑñÝýÿ";
const TO = "AAAAAAaaaaaaEEEEeeeeIIIIiiiiOOOOOoooooUUUUuuuuCcNnYyy";
const MAP = new Map([...FROM].map((c, i) => [c, TO[i]!]));

/** Minúsculas e sem acento (Promoção → promocao). */
export function foldText(t: string): string {
  let out = "";
  for (const c of t) out += MAP.get(c) ?? c;
  return out.toLowerCase();
}

/** Padrão para `like` na coluna search_text (já dobrada): curinga escapado, no máximo 100 caracteres. */
export function searchPattern(term: string): string | null {
  const t = foldText(term.replace(/\s+/g, " ").trim()).slice(0, 100);
  if (!t) return null;
  return `%${t.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

export const TAG_NAME_MAX = 40;
export const TAG_PER_MEDIA_MAX = 30;
export const TAG_WORKSPACE_MAX = 200;
export const TAG_COLORS = ["#7c3aed", "#2563eb", "#0891b2", "#16a34a", "#ca8a04", "#ea580c", "#dc2626", "#db2777", "#475569"] as const;

/** Nome de tag limpo (sem vírgula/ponto e vírgula, espaços simples, 1–40); null se inválido. */
export function normalizeTagName(raw: string): string | null {
  const t = raw.replace(/[,;\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, TAG_NAME_MAX).trim();
  return t ? t : null;
}

/** Lista de ids de tag para o filtro da URL (?tags=a,b): só UUIDs, sem repetição, no máximo 10. */
export function parseTagFilter(raw: string | string[] | undefined): string[] {
  const s = Array.isArray(raw) ? raw.join(",") : (raw ?? "");
  const re = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  return [...new Set(s.split(",").map((x) => x.trim().toLowerCase()).filter((x) => re.test(x)))].slice(0, 10);
}
