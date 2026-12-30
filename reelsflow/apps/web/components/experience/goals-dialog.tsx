"use client";
import { useState } from "react";
import { SlidersHorizontal } from "lucide-react";
import type { UserGoal } from "@reelsflow/domain";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { GoalsPicker } from "./goals-picker";

export function GoalsDialog({ initial }: { initial: UserGoal[] }) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button type="button" variant="ghost" size="sm" className="h-8 px-2 text-primary-on-tint" data-testid="goals-open">
          <SlidersHorizontal aria-hidden /> Personalizar
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>Como você usa a Zellon?</DialogTitle>
          <DialogDescription>Escolha um ou mais objetivos. Os atalhos do Início seguem a sua escolha; nada é ativado ou cobrado.</DialogDescription>
        </DialogHeader>
        <GoalsPicker initial={initial} compact onDone={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  );
}
