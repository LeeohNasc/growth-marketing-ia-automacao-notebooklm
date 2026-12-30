"use client";

import { OPEN_FEEDBACK_EVENT } from "@/components/beta-feedback";
import { Button } from "@/components/ui/button";

/** Abre o mesmo formulário de suporte do menu da conta (fica registrado, com resposta pela equipe). */
export function OpenSupport() {
  return (
    <Button type="button" onClick={() => window.dispatchEvent(new Event(OPEN_FEEDBACK_EVENT))} data-testid="help-open-support">
      Falar com o suporte
    </Button>
  );
}
