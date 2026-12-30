import Link from "next/link";
import { ArrowLeft, ChevronRight, Sparkles } from "lucide-react";
import { cn } from "@/lib/utils";
import { StudioFrame } from "./studio-frame";

/**
 * Ambiente escuro do Zellon AI Studio (redesign, protótipo studio-editor): barra compacta com voltar, trilha
 * "Studio › ferramenta" e ações reais do editor; abaixo, o editor ocupa toda a largura e a altura útil
 * (descontando a barra superior global de 3,75rem). A classe .dark redefine os tokens só aqui dentro; o resto do app
 * segue o tema escolhido. Nenhuma ação é inventada: `actions` recebe apenas o que o editor já faz.
 */
export function StudioShell({
  backHref,
  backLabel,
  tool,
  description,
  actions,
  fill = false,
  bare = false,
  children,
}: {
  backHref: string;
  backLabel: string;
  tool: string;
  description?: string;
  actions?: React.ReactNode;
  /**
   * Modo workspace (editor de vídeo): a moldura ocupa a altura útil real da janela (medida no cliente), o <main>
   * perde os respiros grandes (regra em globals.css via [data-studio-fill]) e a barra do topo fica mais baixa.
   */
  fill?: boolean;
  /**
   * Workspace imersivo (Card Editorial): sem a barra própria da moldura — o editor desenha a sua (voltar, trilha,
   * título e ações) e ocupa a moldura inteira, sem respiros. Combina com `fill`.
   */
  bare?: boolean;
  children: React.ReactNode;
}) {
  // Editores (fill): tela cheia, de borda a borda, com os tokens do Editor de vídeo (.zellon-editor em globals.css).
  // A navegação geral do app some enquanto a moldura existe ([data-editor-fullscreen]) e volta ao sair.
  const frame = cn(
    "dark flex w-full flex-col bg-background text-foreground",
    fill ? "zellon-editor" : "rounded-2xl border shadow-lg",
    bare
      ? "md:overflow-hidden"
      : fill
      ? "gap-2 p-2"
      : // Tablet: janela − barra do celular (3.5rem) − respiros do <main>; desktop: janela − barra superior (3.75rem)
        // − respiros do <main> (1.25rem em cima, 3rem embaixo).
        "gap-3 p-3 md:h-[calc(100dvh-3.5rem-3rem)] lg:h-[calc(100dvh-3.75rem-4.25rem)]",
  );
  const body = bare ? (
    <div className="md:min-h-0 md:flex-1">{children}</div>
  ) : (
    <>
      <div className={cn("flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-b", fill ? "pb-2" : "pb-3")}>
        <Link
          href={backHref}
          aria-label={backLabel}
          title={backLabel}
          className="grid size-9 place-items-center rounded-lg border text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <ArrowLeft className="size-4" aria-hidden />
        </Link>
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-1.5">
            <span className="flex shrink-0 items-center gap-1 text-sm text-muted-foreground">
              Studio <Sparkles className="size-3.5 text-sidebar-sparkle" aria-hidden />
            </span>
            <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
            <h1 className="truncate text-base font-semibold leading-tight">{tool}</h1>
          </div>
          {description && (
            // No modo workspace, a descrição só aparece em janelas altas (≥ 896 px): em 768 px cada linha é prévia.
            <p className={cn("truncate text-xs text-muted-foreground max-md:hidden", fill && "studio-desc-tall")}>{description}</p>
          )}
        </div>
        {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
      </div>
      <div className="md:min-h-0 md:flex-1">{children}</div>
    </>
  );
  return fill ? <StudioFrame className={frame}>{body}</StudioFrame> : <div className={frame}>{body}</div>;
}
