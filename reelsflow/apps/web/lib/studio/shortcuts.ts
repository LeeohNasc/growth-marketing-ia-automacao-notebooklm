/**
 * V5.0 — atalhos do Studio: uma lista só, usada pela tela de ajuda e pela regra de bloqueio.
 * Os atalhos NÃO agem quando a pessoa digita (campos, áreas de texto, listas, edição de texto), quando há uma
 * janela aberta (diálogo) ou com Alt (combinações de leitores de tela e do navegador).
 */
export type StudioShortcut = { keys: string[]; label: string; group: "Reprodução" | "Edição" | "Linha do tempo" | "Tela" };

export const STUDIO_SHORTCUTS: readonly StudioShortcut[] = [
  { keys: ["Espaço"], label: "Reproduzir / pausar", group: "Reprodução" },
  { keys: ["S"], label: "Dividir o clipe no cursor", group: "Edição" },
  { keys: ["Delete", "Backspace"], label: "Excluir o clipe ou texto selecionado", group: "Edição" },
  { keys: ["Ctrl/⌘ + Z"], label: "Desfazer", group: "Edição" },
  { keys: ["Ctrl/⌘ + Shift + Z", "Ctrl/⌘ + Y"], label: "Refazer", group: "Edição" },
  { keys: ["M"], label: "Adicionar ou remover marcador no cursor", group: "Linha do tempo" },
  { keys: ["["], label: "Ir ao corte ou marcador anterior", group: "Linha do tempo" },
  { keys: ["]"], label: "Ir ao próximo corte ou marcador", group: "Linha do tempo" },
  { keys: ["F"], label: "Entrar / sair do modo foco", group: "Tela" },
  { keys: ["Esc"], label: "Sair do modo foco", group: "Tela" },
  { keys: ["?"], label: "Mostrar esta lista de atalhos", group: "Tela" },
];

const TYPING_ROLES = new Set(["textbox", "searchbox", "combobox", "spinbutton", "listbox", "option", "menu", "menuitem", "menuitemradio", "menuitemcheckbox", "slider", "grid", "tree"]);

/** Verdadeiro quando o atalho deve ser ignorado para não atrapalhar digitação, diálogos e tecnologia assistiva. */
export function shortcutBlocked(e: Pick<KeyboardEvent, "target" | "altKey" | "defaultPrevented" | "isComposing">): boolean {
  if (e.defaultPrevented || e.isComposing || e.altKey) return true;
  const el = e.target;
  if (!(el instanceof HTMLElement)) return false;
  if (el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName)) return true;
  const role = el.getAttribute("role");
  if (role && TYPING_ROLES.has(role)) return true;
  // janela modal aberta: as teclas pertencem a ela
  if (el.closest("[role=dialog],[role=alertdialog]") || document.querySelector("[role=dialog][aria-modal=true],[role=alertdialog]")) return true;
  return false;
}
