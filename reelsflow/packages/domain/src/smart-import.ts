/**
 * Smart Import: reconhecimento de links e validações puras (sem rede).
 *
 * - YouTube (watch, youtu.be, Shorts, embed, live, m./music.): só METADADOS pelo oEmbed oficial. O arquivo NÃO é
 *   baixado (os Termos do YouTube proíbem download fora dos recursos oficiais); o usuário envia o original.
 * - Google Drive e Dropbox: links de compartilhamento PÚBLICOS viram o link de download oficial de cada serviço.
 * - URL direta: só https, porta padrão, sem credenciais, sem IP literal; o servidor ainda resolve o DNS e recusa
 *   endereços internos (isBlockedIp) em CADA redirecionamento.
 */

export type ImportSource = "youtube" | "gdrive" | "dropbox" | "direct";
export type ClassifiedUrl =
  | { kind: "youtube"; videoId: string; short: boolean; canonical: string }
  | { kind: "gdrive" | "dropbox" | "direct"; fetchUrl: string; host: string }
  | { kind: "invalid"; reason: ImportUrlError };

export type ImportUrlError = "empty" | "too_long" | "malformed" | "not_https" | "credentials" | "port" | "ip_literal" | "local_host" | "gdrive_folder" | "dropbox_folder";

export const IMPORT_URL_MAX = 2048;

export const IMPORT_URL_MESSAGES: Record<ImportUrlError, string> = {
  empty: "Cole um link.",
  too_long: "Link longo demais.",
  malformed: "Isso não parece um link válido.",
  not_https: "Use um link seguro (https://).",
  credentials: "Links com usuário e senha não são aceitos.",
  port: "Links com porta personalizada não são aceitos.",
  ip_literal: "Use o endereço com nome (domínio), não um número de IP.",
  local_host: "Esse endereço não é público.",
  gdrive_folder: "Esse link é de uma pasta do Google Drive. Abra o vídeo e copie o link do arquivo.",
  dropbox_folder: "Esse link é de uma pasta do Dropbox. Copie o link do arquivo de vídeo.",
};

const YT_ID = /^[A-Za-z0-9_-]{11}$/;
const YT_HOSTS = new Set(["youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com", "youtube-nocookie.com", "www.youtube-nocookie.com"]);
const DRIVE_ID = /^[A-Za-z0-9_-]{10,200}$/;

function parse(raw: string): URL | ImportUrlError {
  const s = raw.trim();
  if (!s) return "empty";
  if (s.length > IMPORT_URL_MAX) return "too_long";
  let u: URL;
  try {
    u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(s) ? s : `https://${s}`);
  } catch {
    return "malformed";
  }
  return u;
}

/** Erros de um endereço que o servidor vai acessar (vale para o link e para cada redirecionamento). */
export function hopUrlError(u: URL): ImportUrlError | null {
  if (u.protocol !== "https:") return "not_https";
  if (u.username || u.password) return "credentials";
  if (u.port && u.port !== "443") return "port";
  const h = u.hostname.toLowerCase().replace(/\.$/, "");
  if (!h || h.startsWith("[") || /^[\d.]+$/.test(h) || /^0x[0-9a-f]+$/i.test(h) || h.includes(":")) return "ip_literal";
  if (!h.includes(".") || h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local") || h.endsWith(".internal") || h.endsWith(".home.arpa")) return "local_host";
  return null;
}

export function classifyImportUrl(raw: string): ClassifiedUrl {
  const u = parse(raw);
  if (typeof u === "string") return { kind: "invalid", reason: u };
  const host = u.hostname.toLowerCase().replace(/\.$/, "");

  // YouTube: reconhecido mesmo em http (só metadados, nunca baixado)
  let yt: string | null = null;
  let short = false;
  if (host === "youtu.be") yt = u.pathname.split("/")[1] ?? null;
  else if (YT_HOSTS.has(host)) {
    const parts = u.pathname.split("/").filter(Boolean);
    if (parts[0] === "watch") yt = u.searchParams.get("v");
    else if (parts[0] === "shorts" || parts[0] === "embed" || parts[0] === "live" || parts[0] === "v") {
      yt = parts[1] ?? null;
      short = parts[0] === "shorts";
    }
  }
  if (yt !== null || host === "youtu.be" || YT_HOSTS.has(host)) {
    if (!yt || !YT_ID.test(yt)) return { kind: "invalid", reason: "malformed" };
    return { kind: "youtube", videoId: yt, short, canonical: short ? `https://www.youtube.com/shorts/${yt}` : `https://www.youtube.com/watch?v=${yt}` };
  }

  const err = hopUrlError(u);
  if (err) return { kind: "invalid", reason: err };

  if (host === "drive.google.com" || host === "docs.google.com" || host === "drive.usercontent.google.com") {
    const parts = u.pathname.split("/").filter(Boolean);
    if (parts.includes("folders")) return { kind: "invalid", reason: "gdrive_folder" };
    const i = parts.indexOf("d");
    const id = (i >= 0 ? parts[i + 1] : null) ?? u.searchParams.get("id");
    if (!id || !DRIVE_ID.test(id)) return { kind: "invalid", reason: "malformed" };
    return { kind: "gdrive", host, fetchUrl: `https://drive.usercontent.google.com/download?id=${id}&export=download&confirm=t` };
  }
  if (host === "dropbox.com" || host === "www.dropbox.com" || host === "dl.dropboxusercontent.com" || host === "dl.dropbox.com") {
    if (/^\/(home|sh|scl\/fo)\b/.test(u.pathname)) return { kind: "invalid", reason: "dropbox_folder" };
    const f = new URL(u.toString());
    f.hash = "";
    if (host !== "dl.dropboxusercontent.com") {
      f.hostname = "www.dropbox.com";
      f.searchParams.delete("raw");
      f.searchParams.set("dl", "1");
    }
    return { kind: "dropbox", host, fetchUrl: f.toString() };
  }
  const f = new URL(u.toString());
  f.hash = "";
  return { kind: "direct", host, fetchUrl: f.toString() };
}

// ---------------------------------------------------------------- IPs

function v4ToInt(ip: string): number | null {
  const p = ip.split(".");
  if (p.length !== 4) return null;
  let n = 0;
  for (const x of p) {
    if (!/^\d{1,3}$/.test(x) || Number(x) > 255) return null;
    n = n * 256 + Number(x);
  }
  return n;
}
const V4_BLOCKED: Array<[string, number]> = [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12],
  ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15],
  ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4],
];
function v4Blocked(n: number): boolean {
  return V4_BLOCKED.some(([base, bits]) => {
    const b = v4ToInt(base)!;
    const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
    return ((n & mask) >>> 0) === ((b & mask) >>> 0);
  });
}

function v6Groups(ip: string): number[] | null {
  let s = ip.toLowerCase().split("%")[0]!;
  // sufixo IPv4 (::ffff:1.2.3.4)
  const m = s.match(/^(.*:)(\d+\.\d+\.\d+\.\d+)$/);
  if (m) {
    const n = v4ToInt(m[2]!);
    if (n === null) return null;
    s = `${m[1]}${(n >>> 16).toString(16)}:${(n & 0xffff).toString(16)}`;
  }
  const halves = s.split("::");
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(":") : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const fill = halves.length === 2 ? 8 - head.length - tail.length : 0;
  if (fill < 0 || (halves.length === 1 && head.length !== 8)) return null;
  const all = [...head, ...Array(fill).fill("0"), ...tail];
  if (all.length !== 8 || all.some((g) => !/^[0-9a-f]{1,4}$/.test(g))) return null;
  return all.map((g) => parseInt(g, 16));
}

/** true = endereço que o servidor NÃO pode acessar (privado, local, reservado, multicast, documentação). Inválido = bloqueado. */
export function isBlockedIp(ip: string): boolean {
  const n4 = v4ToInt(ip);
  if (n4 !== null) return v4Blocked(n4);
  const g = v6Groups(ip);
  if (!g) return true;
  const v4tail = (g[6]! << 16) + g[7]!;
  if (g.slice(0, 5).every((x) => x === 0) && g[5] === 0xffff) return v4Blocked(v4tail >>> 0); // ::ffff:a.b.c.d
  if (g.slice(0, 6).every((x) => x === 0)) return true; // ::, ::1, ::a.b.c.d (obsoleto)
  if (g[0] === 0x64 && g[1] === 0xff9b) return true; // NAT64
  if ((g[0]! & 0xfe00) === 0xfc00) return true; // fc00::/7 (ULA)
  if ((g[0]! & 0xffc0) === 0xfe80) return true; // link-local
  if ((g[0]! & 0xffc0) === 0xfec0) return true; // site-local (obsoleto)
  if ((g[0]! & 0xff00) === 0xff00) return true; // multicast
  if (g[0] === 0x2001 && g[1] === 0x0db8) return true; // documentação
  if (g[0] === 0x2002) return true; // 6to4 (pode embutir IPv4 interno)
  if (g[0] === 0x2001 && g[1] === 0) return true; // Teredo
  return false;
}

// ---------------------------------------------------------------- arquivo

/** MP4/MOV pela caixa ftyp nos primeiros bytes. Outros formatos → null. */
export function sniffVideoMime(head: Uint8Array): "video/mp4" | "video/quicktime" | null {
  if (head.length < 12) return null;
  const tag = String.fromCharCode(head[4]!, head[5]!, head[6]!, head[7]!);
  if (tag !== "ftyp") return null;
  const brand = String.fromCharCode(head[8]!, head[9]!, head[10]!, head[11]!);
  return brand === "qt  " ? "video/quicktime" : "video/mp4";
}

/** Duração (s) pela caixa mvhd, percorrendo as caixas de topo e o moov. null se não houver. */
export function mp4DurationS(buf: Uint8Array): number | null {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const walk = (start: number, end: number, depth: number): number | null => {
    let p = start;
    while (p + 8 <= end) {
      let size = dv.getUint32(p);
      const type = String.fromCharCode(buf[p + 4]!, buf[p + 5]!, buf[p + 6]!, buf[p + 7]!);
      let hdr = 8;
      if (size === 1) {
        if (p + 16 > end) return null;
        size = Number(dv.getBigUint64(p + 8));
        hdr = 16;
      } else if (size === 0) size = end - p;
      if (size < hdr || p + size > end) return null;
      if (type === "moov" && depth === 0) return walk(p + hdr, p + size, 1);
      if (type === "mvhd" && depth === 1) {
        const b = p + hdr;
        const v = buf[b]!;
        const ts = v === 1 ? dv.getUint32(b + 20) : dv.getUint32(b + 12);
        const dur = v === 1 ? Number(dv.getBigUint64(b + 24)) : dv.getUint32(b + 16);
        return ts > 0 ? dur / ts : null;
      }
      p += size;
    }
    return null;
  };
  try {
    return walk(0, buf.byteLength, 0);
  } catch {
    return null;
  }
}

/** Nome legível a partir do Content-Disposition ou do caminho; sem extensão, ≤ 200 caracteres. */
export function importFileName(contentDisposition: string | null, url: string, fallback: string): string {
  let name = "";
  const cd = contentDisposition ?? "";
  const star = cd.match(/filename\*\s*=\s*(?:UTF-8|utf-8)''([^;]+)/);
  const plain = cd.match(/filename\s*=\s*"?([^";]+)"?/);
  try {
    name = star ? decodeURIComponent(star[1]!) : plain ? plain[1]! : decodeURIComponent(new URL(url).pathname.split("/").filter(Boolean).pop() ?? "");
  } catch {
    name = "";
  }
  name = name.replace(/[\u0000-\u001f\u007f]/g, "").replace(/\.[A-Za-z0-9]{1,5}$/, "").trim().slice(0, 200);
  return name || fallback;
}
