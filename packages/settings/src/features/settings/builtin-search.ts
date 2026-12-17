import { IS_LINUX, IS_WINDOWS, isWeb } from "@thock/ipc/platform";
import { shortcutActions } from "@thock/workbench/features/shortcuts/actions";
import { ENGINE_IDS, type EngineId } from "@thock/workbench/features/settings/providers";
import type { SettingsSearchEntry } from "./settings-search";

/**
 * Builtin pages' search index (`settings-search.ts` holds the mechanism): one
 * block per page, in rail order, so coverage is readable in one place — a page
 * whose block is missing is a page whose rows cannot be searched yet.
 *
 * Every `anchor` must exist on that page as a `SettingsRow anchor=` (or the
 * literal `data-setting-anchor` attribute where the row is hand-rolled);
 * `builtin-search.test.tsx` renders each page and fails on either direction of
 * drift (a declared row that never renders, a rendered row nobody indexed).
 *
 * Rows generated from a catalog are mapped from that catalog instead of being
 * spelled out (shortcuts, Beta features) — the page renders `anchor={action.id}`
 * from the same list, so the two cannot drift.
 *
 * Pages whose content is entirely the user's data (Archive's session list,
 * Usage's charts, About's community block) index nothing: their page name is
 * the entry, and searching *their* content is a data search, not a settings
 * search. Pages whose lists hang off a fixed control index that control
 * instead: the Workspaces Groups/Projects/Authorized folders sections, the
 * Skills and
 * Agents & prompts pane tabs.
 */

/** General (`GeneralSection.tsx` + `PromptHistorySettings.tsx`): every row of the
 *  page, in the order the page renders them, so results read in page order. */
const generalEntries: SettingsSearchEntry[] = [
  // Appearance
  {
    page: "general",
    anchor: "theme",
    labelKey: "settings.themeMode",
    sectionKey: "settings.appearance",
  },
  {
    page: "general",
    anchor: "themeDark",
    labelKey: "settings.themeForDark",
    sectionKey: "settings.appearance",
  },
  {
    page: "general",
    anchor: "themeLight",
    labelKey: "settings.themeForLight",
    sectionKey: "settings.appearance",
  },
  {
    page: "general",
    anchor: "replyFont",
    labelKey: "settings.replyFont",
    sectionKey: "settings.appearance",
  },
  // The titlebar style row only renders on Windows (`IS_WINDOWS`); other
  // platforms do not index it, so search never
  // hits a row this platform does not render at all.
  ...(IS_WINDOWS
    ? [
        {
          page: "general",
          anchor: "titlebar",
          labelKey: "settings.titlebar",
          sectionKey: "settings.appearance",
        } satisfies SettingsSearchEntry,
      ]
    : []),
  // Window transparency rows: Linux desktop only, same condition as the page.
  ...(IS_LINUX && !isWeb
    ? [
        {
          page: "general",
          anchor: "windowTransparency",
          labelKey: "settings.windowTransparency",
          sectionKey: "settings.appearance",
        } satisfies SettingsSearchEntry,
        {
          page: "general",
          anchor: "windowOpacity",
          labelKey: "settings.windowOpacity",
          sectionKey: "settings.appearance",
        } satisfies SettingsSearchEntry,
      ]
    : []),
  {
    page: "general",
    anchor: "language",
    labelKey: "settings.language",
    sectionKey: "settings.appearance",
  },
  {
    page: "general",
    anchor: "uiZoom",
    labelKey: "settings.uiZoom",
    sectionKey: "settings.appearance",
  },
  {
    page: "general",
    anchor: "typographyAdvanced",
    labelKey: "settings.typographyAdvanced",
    sectionKey: "settings.appearance",
  },
  {
    page: "general",
    anchor: "uiFontSize",
    labelKey: "settings.uiFontSize",
    sectionKey: "settings.appearance",
    activatorAnchor: "typographyAdvanced",
  },
  {
    page: "general",
    anchor: "contentFontSize",
    labelKey: "settings.contentFontSize",
    sectionKey: "settings.appearance",
    activatorAnchor: "typographyAdvanced",
  },
  {
    page: "general",
    anchor: "codeFontSize",
    labelKey: "settings.codeFontSize",
    sectionKey: "settings.appearance",
    activatorAnchor: "typographyAdvanced",
  },
  {
    page: "general",
    anchor: "uiFontWeight",
    labelKey: "settings.uiFontWeight",
    sectionKey: "settings.appearance",
    activatorAnchor: "typographyAdvanced",
  },
  {
    page: "general",
    anchor: "chatWideLayout",
    labelKey: "settings.chatWideLayout",
    sectionKey: "settings.appearance",
    // "Wide canvas" is our own name; add the usual ways people search for width.
    keywords: ["wide", "width", "layout", "full width", "larghezza", "colonna larga", "margini"],
  },
  {
    page: "general",
    anchor: "uiIconPack",
    labelKey: "settings.uiIconPack",
    sectionKey: "settings.interface",
    keywords: ["icons", "icone", "lucide", "phosphor", "tabler", "pack"],
  },
  {
    page: "general",
    anchor: "textUiFont",
    labelKey: "settings.textUiFont",
    sectionKey: "settings.text",
    keywords: ["font", "carattere", "typeface", "installati", "installed"],
  },
  {
    page: "general",
    anchor: "textCodeFont",
    labelKey: "settings.textCodeFont",
    sectionKey: "settings.text",
    keywords: ["font", "mono", "monospace", "codice", "code"],
  },
  {
    page: "general",
    anchor: "textUiSize",
    labelKey: "settings.textUiSize",
    sectionKey: "settings.text",
    keywords: ["size", "dimensione", "grandezza", "zoom", "testo", "text"],
  },
  {
    page: "general",
    anchor: "uiShortcutHints",
    labelKey: "settings.uiShortcutHints",
    sectionKey: "settings.interface",
    keywords: ["shortcuts","keys","scorciatoie","tasti","keycaps"],
  },
  {
    page: "general",
    anchor: "uiComposerHints",
    labelKey: "settings.uiComposerHints",
    sectionKey: "settings.interface",
    keywords: ["placeholder","hints","suggerimenti","composer"],
  },
  {
    page: "general",
    anchor: "chatColumnWidth",
    labelKey: "settings.chatColumnWidth",
    sectionKey: "settings.appearance",
    keywords: ["column", "width", "reading", "margini", "larghezza", "lettura", "750", "960", "1200"],
  },
  {
    page: "general",
    anchor: "fontFamily",
    labelKey: "settings.fontFamily",
    sectionKey: "settings.appearance",
  },
  {
    page: "general",
    anchor: "codeFontFamily",
    labelKey: "settings.codeFontFamily",
    sectionKey: "settings.appearance",
  },
  {
    page: "general",
    anchor: "sidebarThreadLimit",
    labelKey: "settings.sidebarThreadLimit",
    sectionKey: "settings.appearance",
  },
  // Behavior
  {
    page: "general",
    anchor: "sendShortcut",
    labelKey: "settings.sendShortcut",
    sectionKey: "settings.behavior",
  },
  {
    page: "general",
    anchor: "thinkingAutoCollapse",
    labelKey: "settings.thinkingAutoCollapse",
    sectionKey: "settings.behavior",
  },
  {
    page: "general",
    anchor: "promptHistory",
    labelKey: "settings.promptHistory",
    sectionKey: "settings.behavior",
  },
  {
    page: "general",
    anchor: "fileTreeHideIgnored",
    labelKey: "settings.fileTreeHideIgnored",
    sectionKey: "settings.behavior",
    keywords: ["gitignore", ".gitignore", "ignored", "hidden", "file tree", "ignorati", "nascosti", "albero dei file"],
  },
  {
    page: "general",
    anchor: "githubAvatars",
    labelKey: "settings.githubAvatars",
    sectionKey: "settings.behavior",
    keywords: ["github", "avatar", "privacy", "network", "rete", "immagine", "picture", "project", "progetti"],
  },
  // Input history: the row title carries a count (Manage history
  // ({{count}})); search results drop the count.
  {
    page: "general",
    anchor: "promptHistoryManage",
    labelKey: "settings.promptHistoryManageTitle",
    sectionKey: "settings.promptHistoryManage",
  },
  {
    page: "general",
    anchor: "notifications",
    labelKey: "settings.notificationsEnabled",
    sectionKey: "settings.behavior",
    keywords: ["notifiche", "notifica di sistema", "avvisi", "notification", "notify"],
  },
  ...(IS_WINDOWS && !isWeb
    ? [
        {
          page: "general",
          anchor: "notificationSoundEnabled",
          labelKey: "settings.notificationSoundEnabled",
          sectionKey: "settings.behavior",
          keywords: ["suono notifica", "suono", "notification sound"],
        } satisfies SettingsSearchEntry,
      ]
    : []),
  {
    page: "general",
    anchor: "notifyOnCompletion",
    labelKey: "settings.notifyOnCompletion",
    sectionKey: "settings.behavior",
    keywords: ["risposta completata", "completamento", "completion notification"],
  },
  {
    page: "general",
    anchor: "notifyOnQuestion",
    labelKey: "settings.notifyOnQuestion",
    sectionKey: "settings.behavior",
    keywords: ["domanda", "approvazione", "risposta richiesta", "question notification"],
  },
  {
    page: "general",
    anchor: "notifyOnInterrupted",
    labelKey: "settings.notifyOnInterrupted",
    sectionKey: "settings.behavior",
    keywords: ["interruzione", "connessione interrotta", "interrupted notification"],
  },
  {
    page: "general",
    anchor: "notifyOnError",
    labelKey: "settings.notifyOnError",
    sectionKey: "settings.behavior",
    keywords: ["errore", "errori", "error notification"],
  },
  {
    page: "general",
    anchor: "notifyWhenUnfocusedOnly",
    labelKey: "settings.notifyWhenUnfocusedOnly",
    sectionKey: "settings.behavior",
    keywords: ["in background", "finestra non attiva", "unfocused"],
  },
];

/** Desktop pet (`PetSection.tsx`): row labels are Show desktop pet /
 *  Character / Pet size;
 *  the page title is itself Desktop pet, so the page-title lane finds the name a
 *  user remembers, and the `pet` aliases cover English searches. */
const petEntries: SettingsSearchEntry[] = [
  {
    page: "pet",
    anchor: "petEnabled",
    labelKey: "settings.petEnabled",
    keywords: ["pet", "spritesheet"],
  },
  {
    page: "pet",
    anchor: "petCharacter",
    labelKey: "settings.petCharacter",
    keywords: ["pet"],
  },
  {
    page: "pet",
    anchor: "petScale",
    labelKey: "settings.petScale",
    keywords: ["pet"],
  },
];

/** Shortcuts (`ShortcutsSection.tsx`): one row per action in the metadata table,
 *  breadcrumbed by its group (Session / App / Panel …). The page's own filter box
 *  is unrelated — it narrows the page, not the searched index. */
const shortcutEntries: SettingsSearchEntry[] = shortcutActions.map((action) => ({
  page: "shortcuts",
  anchor: action.id,
  labelKey: action.labelKey,
  sectionKey: `shortcuts.groups.${action.category}`,
}));

/**
 * CLI management pages: the same handful of rows on all 11 engine pages (the
 * engine name is
 * the group heading, so a hit reads "Claude › Official config" and the user picks
 * their engine — the rail already lists enabled engines first). The row set
 * follows each page's own composition:
 *   - dsh has no Official config row (no native config file) and keeps its bin picker
 *     inside Local host, behind the collapsed Connection settings card;
 *   - codex has one path row (Config directory) instead of a bin override;
 *   - pi/omp add Subscription auth / API Key / Custom providers, whose rows are user data
 *     and whose headings are the searchable setting.
 */
function cliPageEntries(engine: EngineId): SettingsSearchEntry[] {
  const rows: {
    anchor: string;
    labelKey: string;
    activatorAnchor?: string;
  }[] = [];
  if (engine !== "dsh") {
    rows.push({ anchor: "cliOfficial", labelKey: "settings.cliOfficial" });
  }
  if (engine === "codex") {
    rows.push({ anchor: "cliHomePath", labelKey: "settings.cliCustomHome" });
  } else if (engine !== "dsh") {
    rows.push({ anchor: "cliBinPath", labelKey: "settings.cliCustomPath" });
  }
  rows.push({ anchor: "cliCustomModels", labelKey: "settings.cliCustomModels" });
  if (engine === "dsh") {
    rows.push({ anchor: "dshHost", labelKey: "settings.dshLocalHost" });
    rows.push({
      anchor: "dshConnection",
      labelKey: "settings.dshConnectionSettings",
    });
    for (const anchor of ["dshCustomPath", "dshHostAddress", "dshAutoStart"] as const) {
      rows.push({
        anchor,
        labelKey: `settings.${anchor}`,
        activatorAnchor: "dshConnection",
      });
    }
  }
  if (engine === "pi" || engine === "omp") {
    rows.push({ anchor: "piAuthOauth", labelKey: "settings.piAuthOauthTitle" });
    rows.push({ anchor: "piAuthApiKey", labelKey: "settings.piAuthApiKeyTitle" });
    rows.push({ anchor: "piAuthCustom", labelKey: "settings.piAuthCustomTitle" });
  }
  if (engine === "codebuddy") {
    rows.push({ anchor: "codebuddyAuth", labelKey: "settings.codebuddyAccountTitle" });
  }
  rows.push({ anchor: "cliChannels", labelKey: "settings.cliChannels" });
  return rows.map((row) => ({ page: `cli:${engine}`, ...row }));
}

/** Agents (`BotsPane.tsx`): its two pane tabs (Custom / Built-in catalog); the tab
 *  itself is the searchable target (the pane content is the user's bots), so a
 *  hit selects that tab. Prompts (`PromptsPane.tsx`) indexes nothing — its list
 *  is the user's own prompts, so the page is reachable by title alone. */
const agentsEntries: SettingsSearchEntry[] = [
  {
    page: "agents",
    anchor: "custom",
    labelKey: "settings.agentTabCustom",
    activatorAnchor: "custom",
  },
  {
    page: "agents",
    anchor: "builtIn",
    labelKey: "settings.agentTabBuiltIn",
    activatorAnchor: "builtIn",
  },
];

/** Workspaces & data → Workspaces (`WorkspacesSection.tsx`): its three
 *  sections (Groups /
 *  Projects / Authorized folders); their rows are the user's own workspaces.
 *  Projects and
 *  Authorized folders only render once there is something to show — a hit then still
 *  opens the page, it just has nothing to flash. Authorized folders is native-only:
 *  the web bridge never routes `grant_root` (`GrantedRootsCard` skips the
 *  section), so indexing it there would point at a row that cannot exist. */
const workspaceEntries: SettingsSearchEntry[] = [
  {
    page: "workspaces",
    anchor: "workspaceGroups",
    labelKey: "settings.workspaceGroups",
  },
  { page: "workspaces", anchor: "projects", labelKey: "settings.projects" },
  ...(isWeb
    ? []
    : [
        {
          page: "workspaces",
          anchor: "grantedRoots",
          labelKey: "settings.grantedRoots",
        } satisfies SettingsSearchEntry,
      ]),
];

export const builtinSearchEntries: SettingsSearchEntry[] = [
  ...generalEntries,

  // Desktop pet (Other)
  ...petEntries,

  // Usage and costs: the tables are user data; only the period selector is a
  // setting, and it carries the words people search for.
  {
    page: "usage",
    anchor: "usagePeriod",
    labelKey: "usage.period",
    sectionKey: "usage.pageTitle",
    keywords: ["costi", "costo", "cost", "token", "spesa", "dollari", "usage", "uso"],
  },
  {
    page: "usage",
    anchor: "usageBudget",
    labelKey: "usage.budget",
    sectionKey: "usage.pageTitle",
    keywords: ["budget", "tetto", "limite di spesa", "spending", "avviso", "mensile", "monthly"],
  },
  {
    page: "usage",
    anchor: "usageBilling",
    labelKey: "usage.billingTitle",
    sectionKey: "usage.pageTitle",
    keywords: ["abbonamento", "subscription", "api", "chiave", "key", "pagamento", "billing", "equivalente"],
  },

  // Network proxy
  {
    page: "proxy",
    anchor: "proxyEnabled",
    labelKey: "settings.proxyEnabled",
    sectionKey: "settings.proxy",
  },
  {
    page: "proxy",
    anchor: "proxyAddress",
    labelKey: "settings.proxyAddress",
    sectionKey: "settings.proxy",
  },

  ...shortcutEntries,



  ...ENGINE_IDS.flatMap(cliPageEntries),

  ...agentsEntries,


  ...workspaceEntries,

  // About → Updates (#121): desktop only, like the rows themselves.
  ...(isWeb
    ? []
    : ([
        {
          page: "about",
          anchor: "updateChannel",
          labelKey: "appUpdate.channel",
          sectionKey: "appUpdate.section",
          keywords: ["update", "aggiornamenti", "pre-release", "prerelease", "rc", "stable", "stabile", "beta", "canale", "channel"],
        },
        {
          page: "about",
          anchor: "appUpdates",
          labelKey: "appUpdate.status",
          sectionKey: "appUpdate.section",
          keywords: ["update", "updates", "aggiorna", "aggiornamento", "versione", "version", "upgrade", "download"],
        },
      ] satisfies SettingsSearchEntry[])),

  // Performance diagnostics: this switch is the page's only settings row (the
  // block that opens the diagnostics dialog is an action entry). react-scan
  // exists only in development builds, and so does its row.
  ...(import.meta.env.DEV
    ? [
        {
          page: "diagnostics",
          anchor: "renderScan",
          labelKey: "diagnostics.renderPanelTitle",
          keywords: ["react-scan"],
        } as const,
      ]
    : []),
];
