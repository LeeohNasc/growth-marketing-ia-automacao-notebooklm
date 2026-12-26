import type { PlaybackReason } from "@/lib/storage/egress";

/** Mensagem para quem tentou abrir/baixar um vídeo e não conseguiu. Nunca diz "não encontrado" quando o motivo é limite. */
export function playbackErrorMessage(reason: PlaybackReason, kind: "video" | "image" = "video"): string {
  switch (reason) {
    case "limit":
      return "Limite mensal de tráfego de vídeos do seu plano atingido. Seus arquivos continuam salvos; o limite renova no dia 1º. Veja o consumo em Plano.";
    case "capacity":
      return "A capacidade de tráfego da plataforma está no limite agora. Seus arquivos continuam salvos; tente de novo mais tarde.";
    case "rate":
      return "Muitos vídeos abertos em pouco tempo. Aguarde um minuto e tente de novo.";
    default:
      return kind === "image" ? "Imagem não encontrada na Biblioteca." : "Vídeo não encontrado na Biblioteca.";
  }
}
