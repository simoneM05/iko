import { clsx, type ClassValue } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

const FAMILIES = [
  "large-title", "display-1", "display-2", "display-3", "display-4", "title-1", "title-2", "title-3",
  "headline", "body", "body-2", "caption-1", "caption-2",
];
const TEXT_STYLES = FAMILIES.flatMap((f) => ["regular", "medium", "semibold", "bold"].map((w) => `${f}-${w}`));

/**
 * shadcn/ui's `cn`, taught the kit's text sizes (tokens.css --text-*) and the
 * text styles of typography.css:
 * without them tailwind-merge reads `text-ui` as a colour and drops it next
 * to `text-fg-1`.
 */
const merge = extendTailwindMerge({
  extend: {
    classGroups: {
      "font-size": [{ text: ["caption", "small", "ui", "read", "heading", "headline", "hero", "code", ...TEXT_STYLES] }],
    },
  },
});

export function cn(...inputs: ClassValue[]): string {
  return merge(clsx(inputs));
}
