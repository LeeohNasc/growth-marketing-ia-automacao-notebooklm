import type { NavItem, NavSection } from "@/lib/nav";
import type { Messages } from "./index";

/** Rótulos do menu no idioma da interface; sem tradução cadastrada, o texto original em português. */
export const itemLabel = (t: Messages, item: Pick<NavItem, "key" | "label">) => t.nav.items[item.key]?.label ?? item.label;
export const itemDescription = (t: Messages, item: Pick<NavItem, "key" | "description">) => t.nav.items[item.key]?.description ?? item.description;
export const sectionLabel = (t: Messages, s: NavSection) => t.nav.sections[s.path] ?? s.label;
export const shortcutLabel = (t: Messages, s: { path: string; label: string }) => t.nav.shortcuts[s.path] ?? s.label;
