import { clsx, type ClassValue } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

/** Classes tipográficas do design system (globals.css) contam como tamanho de fonte, não como cor. */
const twMerge = extendTailwindMerge({
  extend: {
    classGroups: {
      "font-size": [{ text: ["display", "headline", "page-title", "section-title", "card-title", "caption", "eyebrow", "metric"] }],
      "font-family": ["text-tech"],
      shadow: [{ shadow: ["xs", "sm", "md", "lg"] }],
    },
  },
});

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
