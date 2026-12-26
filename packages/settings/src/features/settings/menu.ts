import type { ComponentType } from "react";
import Settings from "@thock/ui/icons/settings";
import Palette from "@thock/ui/icons/palette";
import Smile from "@thock/ui/icons/smile";
import Receipt from "@thock/ui/icons/receipt";
import Cpu from "@thock/ui/icons/cpu";
import Bot from "@thock/ui/icons/bot";
import FileText from "@thock/ui/icons/file-text";
import Sparkles from "@thock/ui/icons/sparkles";
import Plug from "@thock/ui/icons/plug";
import Folder from "@thock/ui/icons/folder";
import Keyboard from "@thock/ui/icons/keyboard";
import Globe from "@thock/ui/icons/globe";
import Info from "@thock/ui/icons/info";

/** One entry of the settings menu. */
export interface MenuEntry {
  id: string;
  labelKey: string;
  icon: ComponentType<{ className?: string; "aria-hidden"?: boolean | "true" | "false" }>;
  /** Page keys it holds, in tab order; more than one shows a tab bar. The
   *  page of each engine (`cli:<engine>`) is behind the engines' own. */
  pages: readonly string[];
}

/** The settings menu: three groups, apart by a gap and without headings. */
export const SETTINGS_MENU: readonly (readonly MenuEntry[])[] = [
  [
    { id: "general", labelKey: "prefs.menu.general", icon: Settings, pages: ["general", "chat", "work", "notifications"] },
    { id: "appearance", labelKey: "prefs.menu.appearance", icon: Palette, pages: ["appearance", "appearanceChat", "appearanceComposer"] },
    { id: "companion", labelKey: "prefs.menu.companion", icon: Smile, pages: ["companion"] },
    { id: "usage", labelKey: "prefs.menu.usage", icon: Receipt, pages: ["usage"] },
  ],
  [
    { id: "engines", labelKey: "prefs.menu.engines", icon: Cpu, pages: ["engines"] },
    { id: "agents", labelKey: "settings.agents", icon: Bot, pages: ["agents"] },
    { id: "prompts", labelKey: "settings.prompts", icon: FileText, pages: ["prompts"] },
    { id: "skills", labelKey: "settings.skills", icon: Sparkles, pages: ["skills"] },
    { id: "mcp", labelKey: "settings.mcp", icon: Plug, pages: ["mcp"] },
  ],
  [
    { id: "projects", labelKey: "settings.workspaces", icon: Folder, pages: ["workspaces", "archivedSessions", "grantedRoots"] },
    { id: "shortcuts", labelKey: "shortcuts.sectionTitle", icon: Keyboard, pages: ["shortcuts"] },
    { id: "network", labelKey: "prefs.menu.network", icon: Globe, pages: ["webAccess", "mcpServer", "proxy"] },
    { id: "about", labelKey: "settings.about", icon: Info, pages: ["about", "diagnostics"] },
  ],
];

/** Id of the entry that holds a page; a page no entry lists is its own. */
export function menuEntryOf(page: string): string {
  if (page.startsWith("cli:")) return "engines";
  for (const group of SETTINGS_MENU) {
    for (const entry of group) if (entry.pages.includes(page)) return entry.id;
  }
  return page;
}

/** Old `?page=` values that named a page under another key. */
export const PAGE_ALIASES: Readonly<Record<string, string>> = {
  dsh: "cli:dsh",
  agentsPrompts: "agents",
  pet: "companion",
  cliConfig: "engines",
};
