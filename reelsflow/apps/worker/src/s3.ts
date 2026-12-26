import { createWriteStream } from "node:fs";
import { readFile } from "node:fs/promises";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { S3Objects, sha256hex } from "@reelsflow/s3";
import type { StorageAdapter } from "./storage";

// Assinatura e operações S3 ficam no pacote compartilhado (@reelsflow/s3), usado também pelo app.
export { S3Signer, S3Objects, EMPTY_SHA256, amzDate, type S3Config } from "@reelsflow/s3";

/** Adaptador do worker: operações S3 do pacote + download/upload em disco. */
export class S3Storage extends S3Objects implements StorageAdapter {
  async download(objectPath: string, destFile: string) {
    const res = await this.fetchImpl(this.s.presign("GET", objectPath, 300));
    if (!res.ok || !res.body) throw new Error(`s3 download ${res.status}`);
    await pipeline(Readable.fromWeb(res.body as never), createWriteStream(destFile));
  }
  async upload(objectPath: string, file: string, contentType: string) {
    const body = await readFile(file);
    const r = this.s.headers("PUT", objectPath, {}, { "content-type": contentType }, sha256hex(body));
    const res = await this.fetchImpl(r.url, { method: "PUT", headers: r.headers, body });
    if (!res.ok) throw new Error(`s3 upload ${res.status} ${(await res.text().catch(() => "")).slice(0, 160)}`);
  }
}
