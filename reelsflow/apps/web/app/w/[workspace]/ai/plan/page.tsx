import type { Metadata } from "next";
import { can } from "@reelsflow/domain";
import { Alert } from "@/components/ui/alert";
import { PageHeader } from "@/components/page-header";
import { requireWorkspace } from "@/lib/session";
import { AiPlanner } from "./planner";

export const metadata: Metadata = { title: "Calendário editorial com IA" };

export default async function AiPlanPage({ params }: { params: Promise<{ workspace: string }> }) {
  const { workspace: slug } = await params;
  const { workspace, role } = await requireWorkspace(slug);
  return (
    <div className="grid gap-5">
      <PageHeader
        title="Calendário editorial com IA"
        description="Sugestões de temas, formatos, legendas e chamadas para 7, 15 ou 30 dias. Nada é criado ou agendado sem você."
      />
      {can(role, "editContent") ? (
        <AiPlanner workspaceId={workspace.id} slug={slug} />
      ) : (
        <Alert>Seu papel neste workspace é somente leitura. Peça a um administrador acesso de editor para usar a IA.</Alert>
      )}
    </div>
  );
}
