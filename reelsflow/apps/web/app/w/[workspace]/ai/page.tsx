import type { Metadata } from "next";
import { can } from "@reelsflow/domain";
import { Alert } from "@/components/ui/alert";
import { PageHeader } from "@/components/page-header";
import { requireWorkspace } from "@/lib/session";
import { AiAssistant } from "./assistant";

export const metadata: Metadata = { title: "Assistente de IA" };

export default async function AiAssistantPage({ params }: { params: Promise<{ workspace: string }> }) {
  const { workspace: slug } = await params;
  const { workspace, role } = await requireWorkspace(slug);
  return (
    <div className="grid gap-5">
      <PageHeader title="Assistente de conteúdo" description="Ideias, revisões, variações, estratégia editorial e campanhas. Usa só os dados deste workspace." />
      {can(role, "editContent") ? (
        <AiAssistant workspaceId={workspace.id} slug={slug} />
      ) : (
        <Alert>Seu papel neste workspace é somente leitura. Peça a um administrador acesso de editor para usar a IA.</Alert>
      )}
    </div>
  );
}
