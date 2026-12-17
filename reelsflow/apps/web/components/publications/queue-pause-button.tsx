"use client";
import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { Pause, Play } from "lucide-react";
import { setQueuePausedAction } from "@/app/w/[workspace]/queue/actions";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm";

/** Pausar/retomar a fila do workspace (mesma ação de antes; só administradores veem o botão). */
export function QueuePauseButton({ slug, paused }: { slug: string; paused: boolean }) {
  const router = useRouter();
  const ask = useConfirm();
  const [pending, start] = useTransition();
  const toggle = async () => {
    if (!paused) {
      const ok = await ask({
        title: "Pausar a fila de publicação?",
        description: "Nada será enviado às redes até você retomar a fila.",
        confirmLabel: "Pausar fila",
        cancelLabel: "Voltar",
      });
      if (!ok) return;
    }
    start(async () => {
      await setQueuePausedAction(slug, !paused);
      router.refresh();
    });
  };
  return (
    <Button variant={paused ? "default" : "outline"} disabled={pending} onClick={toggle}>
      {paused ? <Play aria-hidden /> : <Pause aria-hidden />}
      {paused ? "Retomar fila" : "Pausar fila"}
    </Button>
  );
}
