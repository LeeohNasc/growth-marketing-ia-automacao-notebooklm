import { clsx, type ClassValue } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

/** Classes tipográficas do design system (globals.css) contam como tamanho de fonte, não como cor. */
const twMerge = extendTailwindMerge({
  extend: {
    classGroups: {
      "font-size": [{ text: ["display", "page-title", "section-title", "eyebrow", "metric"] }],
      shadow: [{ shadow: ["xs", "sm", "md", "lg"] }],
    },
  },
});

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
