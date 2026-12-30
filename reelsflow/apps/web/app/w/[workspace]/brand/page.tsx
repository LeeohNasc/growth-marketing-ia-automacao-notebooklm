import type { Metadata } from "next";
import { can, normalizeBrandKit } from "@reelsflow/domain";
import { PageHeader } from "@/components/page-header";
import { signPaths } from "@/lib/media";
import { requireWorkspace } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";
import { BrandKits, type BrandKitItem, type BrandLogo } from "./brand-kits";

export const metadata: Metadata = { title: "Identidade visual" };

export default async function BrandPage({ params }: { params: Promise<{ workspace: string }> }) {
  const { workspace: slug } = await params;
  const { workspace, role } = await requireWorkspace(slug);
  const supabase = await createClient();
  const [{ data: kits }, { data: images }] = await Promise.all([
    supabase.from("brand_kits").select("id, name, config, updated_at").eq("workspace_id", workspace.id).order("name"),
    supabase
      .from("media_assets")
      .select("id, name, thumbnail_path")
      .eq("workspace_id", workspace.id)
      .eq("kind", "image")
      .is("deleted_at", null)
      .neq("status", "uploading")
      .order("created_at", { ascending: false })
      .limit(60),
  ]);
  // Só miniaturas (geradas pelo worker): nenhuma leitura do arquivo original nesta página.
  const urls = await signPaths((images ?? []).map((i) => i.thumbnail_path).filter((p): p is string => !!p), 3600);
  const logos: BrandLogo[] = (images ?? []).map((i) => ({ id: i.id, name: i.name, url: i.thumbnail_path ? (urls.get(i.thumbnail_path) ?? null) : null }));
  const items: BrandKitItem[] = (kits ?? []).map((k) => ({ id: k.id, name: k.name, kit: normalizeBrandKit(k.config), updatedAt: k.updated_at }));
  return (
    <div className="grid max-w-page gap-6">
      <PageHeader
        title="Identidade visual"
        description="Kits com logotipo, cores, fontes e estilo de legenda para aplicar no Studio, nos Cortes automáticos e na edição em massa. Aplicar copia o estilo: editar ou excluir um kit não muda projetos já criados."
      />
      <BrandKits slug={slug} canEdit={can(role, "editContent")} kits={items} logos={logos} />
    </div>
  );
}
