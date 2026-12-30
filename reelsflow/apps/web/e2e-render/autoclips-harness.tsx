import { createRoot } from "react-dom/client";
import { AutoClips } from "../app/w/[workspace]/create/clips/auto-clips";
import { ConfirmProvider } from "../components/ui/confirm";

// V4: Auto Clips real com Supabase falso. Transcrição salva (com tempos por palavra) para o vídeo de teste:
// nenhuma IA e nenhuma transcrição paga são chamadas.
const MID = "long-talk.mp4";
const PHRASES = ["Hoje vou mostrar como organizar a semana.", "Primeiro passo é listar as tarefas.", "Depois separe por prioridade.",
  "Isso evita perder tempo com o que não importa.", "Você sabia que 80% do resultado vem de 20% das tarefas?", "Por isso foque no que gera mais impacto.",
  "Reserve blocos de tempo no calendário.", "Desligue as notificações nesses blocos.", "No fim do dia revise o que foi feito.", "Ajuste o plano para amanhã.",
  "Com o tempo isso vira hábito.", "E a semana rende muito mais.", "Teste por duas semanas e compare.", "Anote o que funcionou melhor."];
(window as unknown as { __fakeTranscript: unknown }).__fakeTranscript = {
  language: "pt", created_at: "2026-12-29T10:00:00Z",
  segments: PHRASES.map((t, i) => ({ s: i * 5, e: i * 5 + 4.6, t })),
};
createRoot(document.getElementById("root")!).render(<ConfirmProvider><AutoClips
  slug="teste" workspaceId="workspace-sintetico" userId="usuario-sintetico" canEdit captionsAvailable aiAvailable={new URLSearchParams(location.search).has("ai")} maxBytes={50 * 1024 * 1024}
  initialMediaId={MID}
  videos={[{ id: MID, name: "Fala de teste", durationS: 70, hasAudio: true, status: "ready", sizeBytes: 1_000_000, createdAt: "2026-12-29T10:00:00Z" }]}
/></ConfirmProvider>);
document.body.dataset.ready = "1";
