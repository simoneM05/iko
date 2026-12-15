import { clsx, type ClassValue } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

/**
 * shadcn/ui's `cn`, taught the kit's text sizes (tokens.css --text-*):
 * without them tailwind-merge reads `text-ui` as a colour and drops it next
 * to `text-fg-1`.
 */
const merge = extendTailwindMerge({
  extend: {
    classGroups: {
      "font-size": [{ text: ["caption", "small", "ui", "read", "heading", "headline", "hero", "code"] }],
    },
  },
});

export function cn(...inputs: ClassValue[]): string {
  return merge(clsx(inputs));
}
