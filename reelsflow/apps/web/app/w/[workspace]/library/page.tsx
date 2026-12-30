import type { Metadata } from "next";
import Link from "next/link";
import { Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/page-header";
import { can } from "@reelsflow/domain";
import { maxUploadBytes, storageCapacity } from "@/lib/limits";
import { formatBytes, normalizeBrandKit, parseTagFilter } from "@reelsflow/domain";
import { createClient } from "@/lib/supabase/server";
import { listCollections, listMedia, listTags } from "@/lib/media";
import { requireWorkspace } from "@/lib/session";
import { Uploader } from "../upload/uploader";
import { SmartImport } from "@/components/smart-import";
import { LibraryView } from "./library-view";

export const metadata: Metadata = { title: "Biblioteca" };

type Search = { enviar?: string; q?: string; status?: string; sort?: string; view?: string; collection?: string; trash?: string; page?: string; tags?: string; kind?: string };

export default async function LibraryPage({ params, searchParams }: { params: Promise<{ workspace: string }>; searchParams: Promise<Search> }) {
  const { workspace: slug } = await params;
  const sp = await searchParams;
  const { workspace, role } = await requireWorkspace(slug);
  const tagFilter = parseTagFilter(sp.tags);
  const query = { q: sp.q, status: sp.status, sort: sp.sort, trash: sp.trash === "1", page: Number(sp.page) || 1, tags: tagFilter, kind: sp.kind };
  // Sem filtro de coleção (o caso do clique no menu), coleções e vídeos são buscados em paralelo.
  // Com filtro, a coleção é validada primeiro, como antes (coleção inexistente = sem filtro).
  const canUpload = can(role, "editContent");
  const supabase = await createClient();
  const [collections, unfiltered, maxBytes, cap, tags] = await Promise.all([
    listCollections(workspace.id),
    sp.collection ? Promise.resolve(null) : listMedia(workspace.id, query),
    canUpload ? maxUploadBytes(workspace.id) : Promise.resolve(0),
    canUpload ? storageCapacity(workspace.id) : Promise.resolve(null),
    listTags(workspace.id),
  ]);
  const { data: kits } = canUpload ? await supabase.from("brand_kits").select("id, name, config").eq("workspace_id", workspace.id).order("name").limit(20) : { data: null };
  const brandKits = (kits ?? []).map((k) => ({ id: k.id, name: k.name, format: normalizeBrandKit(k.config).format }));
  // Limite real informado pelo banco (plano e teto da fase beta, o menor dos dois)
  const capFull = !!cap && (cap.service_full || cap.used_bytes >= cap.limit_bytes);
  const capNear = !!cap && !capFull && cap.used_bytes >= cap.limit_bytes * 0.8;
  const collection = collections.find((c) => c.id === sp.collection)?.id;
  const result = unfiltered ?? (await listMedia(workspace.id, { ...query, collection }));

  const trash = sp.trash === "1";
  const count = `${result.total} ${result.total === 1 ? "arquivo" : "arquivos"}`;

  return (
    <div className="grid max-w-page gap-6">
      <PageHeader
        title="Biblioteca"
        description={
          trash
            ? `Lixeira: ${count}. Itens são removidos definitivamente após 30 dias.`
            : "Seus vídeos, imagens e áudios. Tudo que o Studio exporta também aparece aqui."
        }
        actions={
          canUpload &&
          !trash && (
            <Button asChild>
              <Link href={`/w/${slug}/library?enviar=1#enviar`}>
                <Upload aria-hidden /> Enviar arquivos
              </Link>
            </Button>
          )
        }
      />
      <LibraryView
        // Remonta ao trocar filtros/página: a seleção não "vaza" entre listagens.
        key={[sp.q, sp.status, collection, sp.trash, result.page, sp.tags, sp.kind].join("|")}
        slug={slug}
        canEdit={canUpload}
        items={result.items}
        total={result.total}
        page={result.page}
        pageCount={result.pageCount}
        sort={result.sort}
        collections={collections}
        tags={tags}
        brandKits={brandKits}
        filters={{ q: sp.q ?? "", status: sp.status ?? "", view: sp.view === "list" ? "list" : "grid", collection: collection ?? "", trash, tags: tagFilter.filter((id) => tags.some((t) => t.id === id)), kind: ["video", "image", "audio"].includes(sp.kind ?? "") ? sp.kind! : "" }}
        uploader={
          canUpload && !trash ? (
            // Envio em massa dentro da própria Biblioteca. Duplicados continuam sendo detectados pelo conteúdo do arquivo.
            <details id="enviar" open={sp.enviar === "1"} className="group rounded-xl border border-dashed border-border-strong bg-card [&_summary::-webkit-details-marker]:hidden">
              <summary className="flex cursor-pointer list-none items-center gap-3 px-4 py-3 text-sm">
                <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-primary-soft text-primary-on-tint">
                  <Upload className="size-4" aria-hidden />
                </span>
                <span className="min-w-0">
                  <span className="font-medium">Arraste arquivos aqui ou clique para enviar</span>
                  <span className="block text-xs text-muted-foreground">MP4, MOV e JPEG · vários de uma vez · ou cole um link do Drive, Dropbox ou URL · duplicados são avisados</span>
                </span>
              </summary>
              {cap ? (
                <p
                  data-testid="storage-capacity"
                  role={capFull ? "alert" : undefined}
                  className={`border-t px-4 py-2 text-xs ${capFull ? "text-destructive" : capNear ? "text-warning" : "text-muted-foreground"}`}
                >
                  Armazenamento: {formatBytes(cap.used_bytes)} de {formatBytes(cap.limit_bytes)} usados
                  {cap.plan_limit_bytes && cap.plan_limit_bytes > cap.limit_bytes ? " (limite da fase beta)" : ""} · até {formatBytes(cap.max_file_bytes)} por arquivo
                  {cap.service_full
                    ? " · o armazenamento do serviço está cheio; novos envios ficam bloqueados até liberar espaço."
                    : capFull
                      ? " · limite atingido: exclua vídeos para enviar novos."
                      : capNear
                        ? " · perto do limite."
                        : ""}
                </p>
              ) : null}
              <div className="border-t p-4">
                <Uploader workspaceId={workspace.id} slug={slug} maxBytes={maxBytes} embedded />
              </div>
              <div className="grid gap-2 border-t p-4">
                <p className="text-sm font-medium">Ou importe por link</p>
                <SmartImport slug={slug} workspaceId={workspace.id} canEdit maxBytes={maxBytes} />
              </div>
            </details>
          ) : null
        }
      />
    </div>
  );
}
