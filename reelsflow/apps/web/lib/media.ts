import "server-only";
import { signReadUrls } from "@/lib/storage/object-store";
import { searchPattern } from "@reelsflow/domain";
import type { MediaAssetRow } from "@/lib/database.types";
import { createClient } from "@/lib/supabase/server";

export const PAGE_SIZE = 48;

export type LibraryQuery = {
  q?: string;
  status?: string;
  sort?: string;
  collection?: string;
  trash?: boolean;
  page?: number;
  /** V5.0: ids de tags; o vídeo precisa ter TODAS (E) */
  tags?: string[];
  /** V5.0: vídeo | imagem | áudio */
  kind?: string;
};

export type LibraryItem = Pick<
  MediaAssetRow,
  | "id"
  | "name"
  | "original_filename"
  | "status"
  | "failure_reason"
  | "size_bytes"
  | "duration_ms"
  | "width"
  | "height"
  | "fps"
  | "video_codec"
  | "audio_codec"
  | "compatibility"
  | "default_caption"
  | "default_hashtags"
  | "created_at"
  | "deleted_at"
  | "thumbnail_path"
  | "kind"
  | "tag_ids"
> & { thumbUrl: string | null; position?: number; collectionIds: string[] };

const COLUMNS =
  "id, name, original_filename, status, failure_reason, size_bytes, duration_ms, width, height, fps, video_codec, audio_codec, compatibility, default_caption, default_hashtags, created_at, deleted_at, thumbnail_path, kind, tag_ids";

const STATUSES = new Set(["uploaded", "processing", "ready", "failed"]);
const KINDS = new Set(["video", "image", "audio"]);

/** Lista paginada da biblioteca. Todas as consultas passam pela RLS do usuário. */
export async function listMedia(workspaceId: string, query: LibraryQuery) {
  const supabase = await createClient();
  const page = Math.max(1, query.page ?? 1);
  const from = (page - 1) * PAGE_SIZE;

  let positions: Map<string, number> | null = null;
  if (query.collection) {
    const { data } = await supabase
      .from("collection_items")
      .select("media_asset_id, position")
      .eq("collection_id", query.collection)
      .eq("workspace_id", workspaceId)
      .order("position");
    positions = new Map((data ?? []).map((r) => [r.media_asset_id, r.position]));
  }

  let req = supabase.from("media_assets").select(COLUMNS, { count: "exact" }).eq("workspace_id", workspaceId).neq("status", "uploading");
  req = query.trash ? req.not("deleted_at", "is", null) : req.is("deleted_at", null);
  if (query.status && STATUSES.has(query.status)) {
    req = query.status === "processing" ? req.in("status", ["uploaded", "processing"]) : req.eq("status", query.status as "ready" | "failed");
  }
  // V5.0: nome, nome original, legenda padrão e tags, sem acento nem caixa (search_text já vem dobrado do banco)
  const pattern = query.q ? searchPattern(query.q) : null;
  if (pattern) req = req.like("search_text", pattern);
  if (query.tags?.length) req = req.contains("tag_ids", query.tags);
  if (query.kind && KINDS.has(query.kind)) req = req.eq("kind", query.kind as "video" | "image" | "audio");
  if (positions) req = req.in("id", positions.size ? [...positions.keys()] : ["00000000-0000-0000-0000-000000000000"]);

  const sort = query.sort ?? (positions ? "manual" : "newest");
  if (sort === "oldest") req = req.order("created_at", { ascending: true });
  else if (sort === "name") req = req.order("name", { ascending: true });
  else req = req.order("created_at", { ascending: false });

  // Ordem manual (coleção): ordenada em memória pela posição; coleções são pequenas.
  const manual = sort === "manual" && positions;
  const { data, count, error } = manual ? await req : await req.range(from, from + PAGE_SIZE - 1);
  if (error) throw new Error("Falha ao carregar a biblioteca.");

  let rows = data ?? [];
  if (manual) {
    rows = [...rows].sort((a, b) => (positions!.get(a.id) ?? 0) - (positions!.get(b.id) ?? 0)).slice(from, from + PAGE_SIZE);
  }

  const ids = rows.map((r) => r.id);
  const [{ data: memberships }, thumbs] = await Promise.all([
    ids.length
      ? supabase.from("collection_items").select("media_asset_id, collection_id").in("media_asset_id", ids)
      : Promise.resolve({ data: [] as { media_asset_id: string; collection_id: string }[] }),
    signPaths(rows.map((r) => r.thumbnail_path).filter((p): p is string => Boolean(p)), 3600),
  ]);
  const byMedia = new Map<string, string[]>();
  for (const m of memberships ?? []) byMedia.set(m.media_asset_id, [...(byMedia.get(m.media_asset_id) ?? []), m.collection_id]);

  const items: LibraryItem[] = rows.map((r) => ({
    ...r,
    thumbUrl: r.thumbnail_path ? (thumbs.get(r.thumbnail_path) ?? null) : null,
    position: positions?.get(r.id),
    collectionIds: byMedia.get(r.id) ?? [],
  }));
  return { items, total: count ?? 0, page, pageCount: Math.max(1, Math.ceil((count ?? 0) / PAGE_SIZE)), sort };
}

/** URLs assinadas de curta duração (a policy de storage exige ser membro do workspace). */
export async function signPaths(paths: string[], expiresIn: number): Promise<Map<string, string>> {
  if (!paths.length) return new Map();
  const supabase = await createClient();
  // Supabase (padrão): assinatura pelo usuário + RLS. S3/R2 (preparado): pré-assinatura do servidor, só workspaces do usuário.
  return signReadUrls(supabase, paths, expiresIn);
}

/**
 * Miniaturas: igual a signPaths, mas para imagens (miniatura = o próprio original) prefere a versão pequena
 * `thumb.jpg` gerada no envio, ao lado do original. Sem ela (ex.: Card Editorial), usa o original.
 */
export async function signThumbs(paths: string[], expiresIn: number): Promise<Map<string, string>> {
  const small = (p: string) => (/\/original\.jpe?g$/.test(p) ? p.replace(/original\.jpe?g$/, "thumb.jpg") : null);
  const all = [...new Set(paths.flatMap((p) => [p, small(p)].filter((x): x is string => Boolean(x))))];
  const signed = await signPaths(all, expiresIn);
  const out = new Map<string, string>();
  for (const p of paths) {
    const s = small(p);
    const url = (s && signed.get(s)) || signed.get(p);
    if (url) out.set(p, url);
  }
  return out;
}

export async function listCollections(workspaceId: string) {
  const supabase = await createClient();
  const { data } = await supabase.from("collections").select("id, name").eq("workspace_id", workspaceId).order("name");
  return data ?? [];
}

export type LibraryTag = { id: string; name: string; color: string | null };
/** V5.0: tags do workspace (RLS: membros leem). */
export async function listTags(workspaceId: string): Promise<LibraryTag[]> {
  const supabase = await createClient();
  const { data } = await supabase.from("media_tags").select("id, name, color").eq("workspace_id", workspaceId).order("name").limit(200);
  return data ?? [];
}
