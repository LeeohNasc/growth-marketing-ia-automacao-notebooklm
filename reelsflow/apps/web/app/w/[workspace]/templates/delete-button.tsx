"use client";
import { useTransition } from "react";
import { Button } from "@/components/ui/button";
import { deleteTemplateAction } from "./actions";
import { useConfirm } from "@/components/ui/confirm";

export function DeleteTemplateButton({ slug, id, name }: { slug: string; id: string; name: string }) {
  const [pending, start] = useTransition();
  const ask = useConfirm();
  return (
    <Button
      size="sm"
      variant="ghost"
      disabled={pending}
      onClick={async () => (await ask({ title: `Excluir o padrão “${name}”?`, description: "Campanhas criadas a partir dele não são afetadas.", confirmLabel: "Excluir", destructive: true })) && start(() => deleteTemplateAction(slug, id))}
    >
      Excluir
    </Button>
  );
}
