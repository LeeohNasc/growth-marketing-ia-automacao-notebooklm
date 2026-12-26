import { createHash, createHmac } from "node:crypto";

/**
 * Armazenamento compatível com S3 (Cloudflare R2, Backblaze B2, AWS S3, Supabase Storage via protocolo S3).
 * Assinatura AWS SigV4 própria (sem dependência nova), validada com os vetores oficiais da AWS em s3.test.ts.
 * Pacote compartilhado (worker + app). Preparado, NÃO ligado: o padrão continua Supabase Storage até autorização.
 */
export type S3Config = {
  endpoint: string; // ex.: https://<conta>.r2.cloudflarestorage.com  ou  http://127.0.0.1:54321/storage/v1/s3
  region: string; // R2: "auto"
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  pathStyle?: boolean; // padrão true (R2/Supabase/MinIO); false = bucket no host (endpoint já inclui o bucket)
};

export const sha256hex = (d: string | Buffer) => createHash("sha256").update(d).digest("hex");
const hmac = (k: Buffer | string, d: string) => createHmac("sha256", k).update(d).digest();
/** RFC 3986 (o que a AWS exige): encodeURIComponent + !'()* */
const enc = (s: string) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());
const encPath = (p: string) => p.split("/").map(enc).join("/");
export const EMPTY_SHA256 = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";

export function amzDate(d: Date) {
  const iso = d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  return { amz: iso, day: iso.slice(0, 8) };
}

export class S3Signer {
  constructor(private readonly c: S3Config) {}
  url(key: string) {
    const base = new URL(this.c.endpoint);
    const prefix = base.pathname.replace(/\/$/, "");
    const path = `${prefix}${this.c.pathStyle === false ? "" : "/" + this.c.bucket}${key ? "/" + key : ""}`;
    return { host: base.host, origin: base.origin, path };
  }
  /** Valor de x-amz-copy-source: /bucket/chave (codificada). */
  copySource(key: string) {
    return `/${enc(this.c.bucket)}/${encPath(key)}`;
  }
  private key(day: string) {
    return hmac(hmac(hmac(hmac("AWS4" + this.c.secretAccessKey, day), this.c.region), "s3"), "aws4_request");
  }
  private sign(method: string, path: string, query: Record<string, string>, headers: Record<string, string>, payload: string, now: Date) {
    const { amz, day } = amzDate(now);
    const scope = `${day}/${this.c.region}/s3/aws4_request`;
    const h = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v.trim().replace(/\s+/g, " ")]));
    const names = Object.keys(h).sort();
    const q = Object.keys(query).sort().map((k) => `${enc(k)}=${enc(query[k]!)}`).join("&");
    const canonical = [method, encPath(path), q, names.map((n) => `${n}:${h[n]}\n`).join(""), names.join(";"), payload].join("\n");
    const toSign = ["AWS4-HMAC-SHA256", amz, scope, sha256hex(canonical)].join("\n");
    return { signature: createHmac("sha256", this.key(day)).update(toSign).digest("hex"), scope, amz, signedHeaders: names.join(";"), q };
  }
  /** URL pré-assinada (GET/PUT) — o arquivo continua privado; a URL expira. */
  /**
   * `signedHeaders` entram na assinatura (ex.: content-length e content-type num PUT): quem usar a URL precisa enviar
   * exatamente esses valores, senão o provedor recusa (403). É assim que o tamanho de um envio fica limitado.
   */
  presign(method: "GET" | "PUT" | "HEAD", key: string, expiresIn: number, now = new Date(), extraQuery: Record<string, string> = {}, signedHeaders: Record<string, string> = {}) {
    if (!(expiresIn >= 1 && expiresIn <= 604800)) throw new Error("expiresIn fora de 1..604800 s");
    const u = this.url(key);
    const { amz, day } = amzDate(now);
    const hdrs: Record<string, string> = { host: u.host };
    for (const [k, v] of Object.entries(signedHeaders)) hdrs[k.toLowerCase()] = v;
    const query: Record<string, string> = {
      ...extraQuery,
      "X-Amz-Algorithm": "AWS4-HMAC-SHA256",
      "X-Amz-Credential": `${this.c.accessKeyId}/${day}/${this.c.region}/s3/aws4_request`,
      "X-Amz-Date": amz,
      "X-Amz-Expires": String(expiresIn),
      "X-Amz-SignedHeaders": Object.keys(hdrs).sort().join(";"),
    };
    const s = this.sign(method, u.path, query, hdrs, "UNSIGNED-PAYLOAD", now);
    return `${u.origin}${encPath(u.path)}?${s.q}&X-Amz-Signature=${s.signature}`;
  }
  /** Cabeçalhos assinados para uma requisição direta (lista, apagar, HEAD). */
  headers(method: string, key: string, query: Record<string, string> = {}, extra: Record<string, string> = {}, payloadHash = EMPTY_SHA256, now = new Date()) {
    const u = this.url(key);
    const { amz } = amzDate(now);
    const hdr: Record<string, string> = { host: u.host, "x-amz-content-sha256": payloadHash, "x-amz-date": amz, ...extra };
    const s = this.sign(method, u.path, query, hdr, payloadHash, now);
    const auth = `AWS4-HMAC-SHA256 Credential=${this.c.accessKeyId}/${s.scope},SignedHeaders=${s.signedHeaders},Signature=${s.signature}`;
    const { host: _h, ...rest } = hdr;
    void _h;
    return { url: `${u.origin}${encPath(u.path)}${s.q ? "?" + s.q : ""}`, headers: { ...rest, authorization: auth } };
  }
}

export class S3Objects {
  protected readonly s: S3Signer;
  constructor(cfg: S3Config, protected readonly fetchImpl: typeof fetch = fetch) {
    this.s = new S3Signer(cfg);
  }
  /** Envia um corpo em memória (miniaturas, arquivos pequenos). Vídeos grandes: multipart. */
  async putObject(objectPath: string, body: Uint8Array, contentType: string) {
    const buf = Buffer.from(body);
    const r = this.s.headers("PUT", objectPath, {}, { "content-type": contentType }, sha256hex(buf));
    const res = await this.fetchImpl(r.url, { method: "PUT", headers: r.headers, body: buf });
    if (!res.ok) throw new Error(`s3 upload ${res.status} ${(await res.text().catch(() => "")).slice(0, 160)}`);
  }
  /** Tamanho do objeto (HEAD) ou null se não existir. */
  async size(objectPath: string): Promise<number | null> {
    const r = this.s.headers("HEAD", objectPath);
    const res = await this.fetchImpl(r.url, { method: "HEAD", headers: r.headers });
    return res.ok ? Number(res.headers.get("content-length") ?? 0) : null;
  }
  async remove(objectPaths: string[]) {
    for (const p of objectPaths) {
      const r = this.s.headers("DELETE", p);
      const res = await this.fetchImpl(r.url, { method: "DELETE", headers: r.headers });
      if (!res.ok && res.status !== 404) throw new Error(`s3 delete ${res.status}`);
    }
  }
  async list(prefix: string) {
    const out: string[] = [];
    let token: string | undefined;
    do {
      const q: Record<string, string> = { "list-type": "2", prefix, "max-keys": "1000", ...(token ? { "continuation-token": token } : {}) };
      const r = this.s.headers("GET", "", q);
      const res = await this.fetchImpl(r.url, { headers: r.headers });
      if (!res.ok) throw new Error(`s3 list ${res.status}`);
      const xml = await res.text();
      for (const m of xml.matchAll(/<Key>([^<]+)<\/Key>/g)) out.push(decodeXml(m[1]!));
      token = /<IsTruncated>true<\/IsTruncated>/.test(xml) ? decodeXml(/<NextContinuationToken>([^<]+)</.exec(xml)?.[1] ?? "") || undefined : undefined;
    } while (token);
    return out;
  }
  async exists(objectPath: string) {
    const r = this.s.headers("HEAD", objectPath);
    const res = await this.fetchImpl(r.url, { method: "HEAD", headers: r.headers });
    return res.ok;
  }
  /** URL de leitura pré-assinada (síncrona; sem rede). */
  presignGet(objectPath: string, expiresInSeconds: number, now = new Date()) {
    return this.s.presign("GET", objectPath, expiresInSeconds, now);
  }
  async signedUrl(objectPath: string, expiresInSeconds: number) {
    return this.s.presign("GET", objectPath, expiresInSeconds);
  }

  // ── Upload retomável (multipart S3). O servidor cria/conclui; o navegador envia cada parte por URL pré-assinada.
  // Retomar = listParts(uploadId) e reenviar só as partes ausentes. Partes de 5 MiB a 5 GiB (exceto a última).
  async createMultipart(objectPath: string, contentType: string): Promise<string> {
    const r = this.s.headers("POST", objectPath, { uploads: "" }, { "content-type": contentType });
    const res = await this.fetchImpl(r.url, { method: "POST", headers: r.headers });
    const id = /<UploadId>([^<]+)<\/UploadId>/.exec(await res.text())?.[1];
    if (!res.ok || !id) throw new Error(`s3 multipart create ${res.status}`);
    return decodeXml(id);
  }
  /** `contentLength` (opcional) fica assinado: a parte precisa ter exatamente esse tamanho. */
  presignPart(objectPath: string, uploadId: string, partNumber: number, expiresIn = 3600, contentLength?: number) {
    if (!(Number.isInteger(partNumber) && partNumber >= 1 && partNumber <= 10000)) throw new Error("partNumber fora de 1..10000");
    const h: Record<string, string> = contentLength === undefined ? {} : { "content-length": String(contentLength) };
    return this.s.presign("PUT", objectPath, expiresIn, new Date(), { partNumber: String(partNumber), uploadId }, h);
  }
  /** Envia uma parte pelo servidor (importação por link). */
  async uploadPart(objectPath: string, uploadId: string, partNumber: number, body: Uint8Array) {
    const res = await this.fetchImpl(this.presignPart(objectPath, uploadId, partNumber, 900, body.byteLength), { method: "PUT", body: Buffer.from(body) });
    if (!res.ok) throw new Error(`s3 part ${res.status}`);
    return res.headers.get("etag") ?? "";
  }
  /** PUT de um objeto inteiro pelo navegador, com tamanho e tipo assinados. */
  presignPut(objectPath: string, contentLength: number, contentType: string, expiresIn = 900) {
    return this.s.presign("PUT", objectPath, expiresIn, new Date(), {}, { "content-length": String(contentLength), "content-type": contentType });
  }
  /** Cópia dentro do bucket (CopyObject). */
  async copyObject(fromPath: string, toPath: string) {
    const src = this.s.copySource(fromPath);
    const r = this.s.headers("PUT", toPath, {}, { "x-amz-copy-source": src });
    const res = await this.fetchImpl(r.url, { method: "PUT", headers: r.headers });
    const xml = await res.text();
    if (!res.ok || /<Error>/.test(xml)) throw new Error(`s3 copy ${res.status}`);
  }
  /** Lê um objeto inteiro (arquivos pequenos/médios; vídeos até o limite do plano). */
  async getObject(objectPath: string): Promise<ArrayBuffer | null> {
    const res = await this.fetchImpl(this.s.presign("GET", objectPath, 300));
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`s3 get ${res.status}`);
    return res.arrayBuffer();
  }
  async listParts(objectPath: string, uploadId: string): Promise<{ partNumber: number; etag: string; size: number }[]> {
    const out: { partNumber: number; etag: string; size: number }[] = [];
    let marker: string | undefined;
    do {
      const r = this.s.headers("GET", objectPath, { uploadId, ...(marker ? { "part-number-marker": marker } : {}) });
      const res = await this.fetchImpl(r.url, { headers: r.headers });
      if (!res.ok) throw new Error(`s3 multipart list ${res.status}`);
      const xml = await res.text();
      for (const m of xml.matchAll(/<Part>([\s\S]*?)<\/Part>/g)) {
        const g = (tag: string) => new RegExp(`<${tag}>([^<]*)</${tag}>`).exec(m[1]!)?.[1] ?? "";
        out.push({ partNumber: Number(g("PartNumber")), etag: decodeXml(g("ETag")), size: Number(g("Size")) });
      }
      marker = /<IsTruncated>true<\/IsTruncated>/.test(xml) ? /<NextPartNumberMarker>(\d+)</.exec(xml)?.[1] : undefined;
    } while (marker);
    return out;
  }
  async completeMultipart(objectPath: string, uploadId: string, parts: { partNumber: number; etag: string }[]) {
    const body = Buffer.from(
      `<CompleteMultipartUpload>${[...parts].sort((a, b) => a.partNumber - b.partNumber).map((p) => `<Part><PartNumber>${p.partNumber}</PartNumber><ETag>${escXml(p.etag)}</ETag></Part>`).join("")}</CompleteMultipartUpload>`,
    );
    const r = this.s.headers("POST", objectPath, { uploadId }, { "content-type": "application/xml" }, sha256hex(body));
    const res = await this.fetchImpl(r.url, { method: "POST", headers: r.headers, body });
    const xml = await res.text();
    // S3 pode responder 200 com <Error> no corpo.
    if (!res.ok || /<Error>/.test(xml)) throw new Error(`s3 multipart complete ${res.status}`);
  }
  async abortMultipart(objectPath: string, uploadId: string) {
    const r = this.s.headers("DELETE", objectPath, { uploadId });
    const res = await this.fetchImpl(r.url, { method: "DELETE", headers: r.headers });
    if (!res.ok && res.status !== 404) throw new Error(`s3 multipart abort ${res.status}`);
  }
}
export const escXml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
export const decodeXml = (s: string) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
