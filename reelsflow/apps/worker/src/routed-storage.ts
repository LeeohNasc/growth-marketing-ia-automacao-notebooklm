import type { Db } from "./db";
import type { StorageAdapter } from "./storage";

/**
 * Armazenamento roteado por workspace (mig 56): cada caminho `{workspace}/...` vai para o Supabase ou para o S3/R2
 * conforme `workspaces.storage_backend`. Durante a migração (migrating) e a reversão (reverting) a leitura tenta o
 * destino novo e cai no outro; a remoção apaga dos dois (o que não existir é ignorado). Sem S3 configurado o worker
 * continua usando só o SupabaseStorage (este adaptador nem é criado).
 */
export type Backend = "supabase" | "migrating" | "s3" | "reverting";
const WS = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\//;

export class RoutedStorage implements StorageAdapter {
  private cache = new Map<string, { b: Backend; at: number }>();
  constructor(
    private readonly supabase: StorageAdapter,
    private readonly s3: StorageAdapter,
    private readonly db: Db,
    private readonly ttlMs = 15_000,
  ) {}

  async backendOf(objectPath: string): Promise<Backend> {
    const ws = WS.exec(objectPath)?.[1];
    if (!ws || objectPath.includes("..")) throw new Error("invalid storage path");
    const hit = this.cache.get(ws);
    if (hit && Date.now() - hit.at < this.ttlMs) return hit.b;
    const { rows } = await this.db.query<{ storage_backend: Backend }>("select storage_backend from public.workspaces where id = $1", [ws]);
    const b = rows[0]?.storage_backend ?? "supabase";
    this.cache.set(ws, { b, at: Date.now() });
    return b;
  }
  /** Ordem de leitura: destino atual primeiro, o outro como reserva nas transições. */
  private async readOrder(p: string): Promise<StorageAdapter[]> {
    const b = await this.backendOf(p);
    if (b === "s3") return [this.s3];
    if (b === "supabase") return [this.supabase];
    return b === "migrating" ? [this.s3, this.supabase] : [this.supabase, this.s3];
  }
  private async writeTo(p: string) {
    const b = await this.backendOf(p);
    return b === "s3" || b === "migrating" ? this.s3 : this.supabase;
  }

  async download(objectPath: string, destFile: string) {
    const order = await this.readOrder(objectPath);
    for (const [i, s] of order.entries()) {
      if (i < order.length - 1 && !(await s.exists(objectPath).catch(() => false))) continue;
      return s.download(objectPath, destFile);
    }
  }
  async upload(objectPath: string, file: string, contentType: string) {
    return (await this.writeTo(objectPath)).upload(objectPath, file, contentType);
  }
  async remove(objectPaths: string[]) {
    await this.supabase.remove(objectPaths);
    await this.s3.remove(objectPaths);
  }
  async list(prefix: string) {
    const order = await this.readOrder(prefix.endsWith("/") ? prefix : prefix + "/");
    const all = await Promise.all(order.map((s) => s.list(prefix)));
    return [...new Set(all.flat())];
  }
  async exists(objectPath: string) {
    for (const s of await this.readOrder(objectPath)) if (await s.exists(objectPath)) return true;
    return false;
  }
  async signedUrl(objectPath: string, expiresInSeconds: number) {
    const order = await this.readOrder(objectPath);
    for (const [i, s] of order.entries()) {
      if (i < order.length - 1 && !(await s.exists(objectPath).catch(() => false))) continue;
      return s.signedUrl(objectPath, expiresInSeconds);
    }
    return null;
  }
}
