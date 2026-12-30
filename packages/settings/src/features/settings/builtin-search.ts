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

/** Rows a platform does not draw are not searched there either. */
const only = (shown: boolean, rows: SettingsSearchEntry[]): SettingsSearchEntry[] => (shown ? rows : []);

/** General, one block per tab (`GeneralAppSection.tsx`, `ChatWritingSection.tsx`,
 *  `AgentsWorkSection.tsx`, `NotificationsSection.tsx`). */
const generalEntries: SettingsSearchEntry[] = [
  // App
  {
    page: "general",
    anchor: "language",
    labelKey: "prefs.app.language",
    keywords: ["italiano", "english", "inglese", "language"],
  },
  {
    page: "general",
    anchor: "sidebarThreadLimit",
    labelKey: "prefs.app.threads",
    keywords: ["sidebar", "barra laterale", "conversazioni", "conversations"],
  },
  {
    page: "general",
    anchor: "sidebarChatDays",
    labelKey: "prefs.app.chatDays",
    keywords: ["sidebar", "barra laterale", "vecchie", "old", "recenti", "recent", "giorni", "days"],
  },
  {
    page: "general",
    anchor: "projectOrder",
    labelKey: "prefs.app.projectOrder",
    keywords: ["sidebar", "barra laterale", "ordine", "order", "sort", "progetti", "projects"],
  },
  {
    page: "general",
    anchor: "fileTreeHideIgnored",
    labelKey: "settings.fileTreeHideIgnored",
    sectionKey: "prefs.app.chatsFiles",
    keywords: ["gitignore", ".gitignore", "ignored", "hidden", "file tree", "ignorati", "nascosti", "albero dei file"],
  },
  {
    page: "general",
    anchor: "githubAvatars",
    labelKey: "settings.githubAvatars",
    keywords: ["github", "avatar", "privacy", "network", "rete", "immagine", "picture", "project", "progetti"],
  },
  ...only(!isWeb && (IS_LINUX || IS_WINDOWS), [
    {
      page: "general",
      anchor: "autostart",
      labelKey: "prefs.app.autostart",
      sectionKey: "prefs.app.openClose",
      keywords: ["avvio", "startup", "autostart", "login", "accensione"],
    },
  ]),
  ...only(!isWeb, [
    {
      page: "general",
      anchor: "trayIcon",
      labelKey: "prefs.app.tray",
      sectionKey: "prefs.app.openClose",
      keywords: ["tray", "menu bar", "barra dei menu", "icona", "attività", "tasks"],
    },
  ]),
  {
    page: "general",
    anchor: "reopenTabs",
    labelKey: "prefs.app.reopen",
    sectionKey: "prefs.app.openClose",
    keywords: ["schede", "tabs", "sessione", "session", "restore", "ripristina"],
  },
  {
    page: "general",
    anchor: "archiveAfterDays",
    labelKey: "prefs.app.archive",
    sectionKey: "prefs.app.chatsFiles",
    keywords: ["archivio", "archive", "vecchie", "old"],
  },
  {
    page: "general",
    anchor: "confirmDelete",
    labelKey: "prefs.app.confirmDelete",
    sectionKey: "prefs.app.chatsFiles",
    keywords: ["conferma", "confirm", "delete", "elimina"],
  },
  ...only(!isWeb, [
    {
      page: "general",
      anchor: "openFilesWith",
      labelKey: "prefs.app.openFiles",
      sectionKey: "prefs.app.chatsFiles",
      keywords: ["editor", "vs code", "vscode", "cursor", "ide"],
    },
  ]),
  {
    page: "general",
    anchor: "autoSaveFiles",
    labelKey: "prefs.app.autoSave",
    sectionKey: "prefs.app.chatsFiles",
    keywords: ["autosave", "salvataggio", "salva"],
  },
  {
    page: "general",
    anchor: "terminalShell",
    labelKey: "prefs.app.terminal",
    sectionKey: "prefs.app.chatsFiles",
    keywords: ["shell", "bash", "zsh", "fish", "powershell", "console"],
  },
  ...only(!isWeb && IS_LINUX, [
    {
      page: "general",
      anchor: "browserCache",
      labelKey: "prefs.app.browserCache",
      sectionKey: "prefs.app.chatsFiles",
      keywords: ["cache", "svuota", "clear", "spazio", "space", "web"],
    },
  ]),
  {
    page: "general",
    anchor: "clock",
    labelKey: "prefs.app.clock",
    keywords: ["ora", "orologio", "time", "24", "12", "am", "pm"],
  },
  {
    page: "general",
    anchor: "moveSettings",
    labelKey: "prefs.app.move",
    sectionKey: "prefs.app.yours",
    keywords: ["esporta", "importa", "export", "import", "backup", "trasferisci"],
  },
  {
    page: "general",
    anchor: "resetSettings",
    labelKey: "prefs.app.reset",
    sectionKey: "prefs.app.yours",
    keywords: ["ripristina", "reset", "default", "predefiniti"],
  },
  // Chat and writing
  {
    page: "chat",
    anchor: "sendShortcut",
    labelKey: "pages.simple.chat.send",
    keywords: ["invio", "enter", "ctrl", "cmd", "scorciatoia", "shortcut"],
  },
  {
    page: "chat",
    anchor: "newChatEngine",
    labelKey: "prefs.chat.startWith",
    sectionKey: "prefs.chat.typing",
    keywords: ["motore", "engine", "predefinito", "default"],
  },
  {
    page: "chat",
    anchor: "keepDrafts",
    labelKey: "prefs.chat.drafts",
    sectionKey: "prefs.chat.typing",
    keywords: ["bozza", "bozze", "draft", "drafts"],
  },
  {
    page: "chat",
    anchor: "foldPastedText",
    labelKey: "prefs.chat.fold",
    sectionKey: "prefs.chat.typing",
    keywords: ["incolla", "paste", "testo lungo"],
  },
  {
    page: "chat",
    anchor: "promptHistory",
    labelKey: "prefs.chat.complete",
    sectionKey: "prefs.chat.typing",
    keywords: ["cronologia", "history", "completamento", "suggerimenti", "completion", "tab"],
  },
  {
    page: "chat",
    anchor: "promptHistoryManage",
    labelKey: "prefs.chat.past",
    sectionKey: "prefs.chat.typing",
    keywords: ["cronologia", "history", "cancella", "clear", "privacy"],
  },
  {
    page: "chat",
    anchor: "toolRows",
    labelKey: "prefs.chat.tools",
    sectionKey: "prefs.chat.replies",
    keywords: ["comandi", "tool", "strumenti", "log", "dettagli"],
  },
  {
    page: "chat",
    anchor: "messageTime",
    labelKey: "prefs.chat.time",
    sectionKey: "prefs.chat.replies",
    keywords: ["orario", "timestamp", "time"],
  },
  {
    page: "chat",
    anchor: "messageCost",
    labelKey: "prefs.chat.cost",
    sectionKey: "prefs.chat.replies",
    keywords: ["costo", "prezzo", "spesa", "price", "dollari", "token"],
  },
  {
    page: "chat",
    anchor: "followReply",
    labelKey: "prefs.chat.follow",
    sectionKey: "prefs.chat.replies",
    keywords: ["scroll", "scorrimento", "autoscroll"],
  },
  {
    page: "chat",
    anchor: "thinkingAutoCollapse",
    labelKey: "prefs.chat.thinking",
    sectionKey: "prefs.chat.replies",
    keywords: ["ragionamento", "thinking", "reasoning", "pensiero"],
  },
  // Agents at work
  {
    page: "work",
    anchor: "permission",
    labelKey: "prefs.work.freedom",
    keywords: ["permessi", "permission", "approvazione", "approval", "bypass", "autonomia"],
  },
  {
    page: "work",
    anchor: "maxRunning",
    labelKey: "prefs.work.together",
    sectionKey: "prefs.work.during",
    keywords: ["parallelo", "parallel", "insieme", "contemporanei", "coda"],
  },
  {
    page: "work",
    anchor: "chatSpendCap",
    labelKey: "prefs.work.spend",
    sectionKey: "prefs.work.during",
    keywords: ["budget", "tetto", "spesa", "limite di spesa", "costo", "cap"],
  },
  {
    page: "work",
    anchor: "whileRunning",
    labelKey: "prefs.work.typing",
    sectionKey: "prefs.work.during",
    keywords: ["coda", "queue", "interrompi", "interrupt"],
  },
  ...only(!isWeb, [
    {
      page: "work",
      anchor: "appControl",
      labelKey: "prefs.work.app.name",
      sectionKey: "prefs.work.during",
      keywords: ["mcp", "browser", "pagina", "page", "file", "pannelli", "panels", "strumenti", "tools", "finestra", "window"],
    },
  ]),
  ...only(!isWeb && IS_LINUX, [
    {
      page: "work",
      anchor: "appReadPages",
      labelKey: "prefs.work.readPages.name",
      sectionKey: "prefs.work.during",
      keywords: ["browser", "leggere", "read", "pagina", "page", "sito", "site", "screenshot", "immagine", "picture"],
    },
    {
      page: "work",
      anchor: "appUsePages",
      labelKey: "prefs.work.usePages.name",
      sectionKey: "prefs.work.during",
      keywords: ["browser", "usare", "use", "clic", "click", "scrivere", "type", "tasti", "keys", "pagina", "page", "sito", "site"],
    },
  ]),
  ...only(!isWeb && (IS_LINUX || IS_WINDOWS), [
    {
      page: "work",
      anchor: "keepAwake",
      labelKey: "prefs.work.awake",
      sectionKey: "prefs.work.during",
      keywords: ["sospensione", "sleep", "standby", "schermo", "energia"],
    },
  ]),
  {
    page: "work",
    anchor: "resumeAtLimit",
    labelKey: "prefs.work.resume",
    sectionKey: "prefs.work.stuck",
    keywords: ["limite", "limit", "riprendi", "resume", "retry"],
  },
  {
    page: "work",
    anchor: "autoCompact",
    labelKey: "prefs.work.compact",
    sectionKey: "prefs.work.stuck",
    keywords: ["contesto", "context", "memoria", "compact", "compatta", "riassunto"],
  },
  // Notifications
  {
    page: "notifications",
    anchor: "notifications",
    labelKey: "prefs.notify.on",
    keywords: ["avvisi", "notification", "notify", "notifica di sistema"],
  },
  {
    page: "notifications",
    anchor: "notifyOnCompletion",
    labelKey: "prefs.notify.done",
    sectionKey: "prefs.notify.what",
    keywords: ["risposta", "completata", "completion", "finito"],
  },
  {
    page: "notifications",
    anchor: "notifyOnQuestion",
    labelKey: "prefs.notify.needs",
    sectionKey: "prefs.notify.what",
    keywords: ["domanda", "approvazione", "permesso", "question"],
  },
  {
    page: "notifications",
    anchor: "notifyOnError",
    labelKey: "pages.simple.notify.wrong",
    sectionKey: "prefs.notify.what",
    keywords: ["errore", "interruzione", "error", "interrupted", "connessione"],
  },
  {
    page: "notifications",
    anchor: "notifyLimits",
    labelKey: "pages.simple.notify.limit",
    sectionKey: "prefs.notify.what",
    keywords: ["limiti", "limits", "piano", "abbonamento", "80", "95"],
  },
  {
    page: "notifications",
    anchor: "notifyWhenUnfocusedOnly",
    labelKey: "prefs.notify.away",
    sectionKey: "prefs.notify.how",
    keywords: ["background", "sfondo", "finestra", "unfocused"],
  },
  {
    page: "notifications",
    anchor: "notificationSoundEnabled",
    labelKey: "pages.simple.notify.sound",
    sectionKey: "prefs.notify.how",
    keywords: ["suono", "audio", "sound", "goccia", "campanella", "tocco"],
  },
  {
    page: "notifications",
    anchor: "notifyAgainAfter",
    labelKey: "prefs.notify.again",
    sectionKey: "prefs.notify.how",
    keywords: ["promemoria", "reminder", "ripeti"],
  },
  ...only(!isWeb && !IS_WINDOWS, [
    {
      page: "notifications",
      anchor: "notifyBadge",
      labelKey: "prefs.notify.badge",
      sectionKey: "prefs.notify.how",
      keywords: ["badge", "icona", "contatore", "count"],
    },
  ]),
  {
    page: "notifications",
    anchor: "notifyMinSeconds",
    labelKey: "prefs.notify.long",
    sectionKey: "prefs.notify.how",
    keywords: ["durata", "secondi", "breve", "duration"],
  },
  {
    page: "notifications",
    anchor: "notifyQuietHours",
    labelKey: "prefs.notify.quiet",
    sectionKey: "prefs.notify.how",
    keywords: ["notte", "silenzio", "non disturbare", "do not disturb", "night"],
  },
  {
    page: "notifications",
    anchor: "notifyTest",
    labelKey: "prefs.notify.test",
    sectionKey: "prefs.notify.how",
    keywords: ["test", "prova"],
  },
];

/** Appearance, one block per tab (`AppearanceAppSection.tsx`,
 *  `AppearanceChatSection.tsx`, `AppearanceComposerSection.tsx`). */
const appearanceEntries: SettingsSearchEntry[] = [
  // App
  {
    page: "appearance",
    anchor: "theme",
    labelKey: "prefs.look.theme",
    keywords: ["tema chiaro", "tema scuro", "light theme", "dark theme", "colori", "colours"],
  },
  {
    page: "appearance",
    anchor: "textUiFont",
    labelKey: "prefs.look.font",
    sectionKey: "prefs.look.window",
    keywords: ["font", "carattere", "typeface", "installati", "installed"],
  },
  {
    page: "appearance",
    anchor: "uiZoom",
    labelKey: "prefs.look.zoom",
    sectionKey: "prefs.look.window",
    keywords: ["size", "dimensione", "grandezza", "ingrandisci", "testo", "text"],
  },
  {
    page: "appearance",
    anchor: "sidebarDensity",
    labelKey: "prefs.look.density",
    sectionKey: "prefs.look.window",
    keywords: ["sidebar", "compatto", "compact", "densità", "density"],
  },
  // The title bar choice exists on Windows only, transparency on the Linux
  // desktop only: the same conditions as the rows.
  ...only(IS_WINDOWS && !isWeb, [
    { page: "appearance", anchor: "titlebar", labelKey: "settings.titlebar", sectionKey: "prefs.look.window" },
  ]),
  ...only(IS_LINUX && !isWeb, [
    {
      page: "appearance",
      anchor: "windowTransparency",
      labelKey: "settings.windowTransparency",
      sectionKey: "prefs.look.window",
    },
    {
      page: "appearance",
      anchor: "windowOpacity",
      labelKey: "settings.windowOpacity",
      sectionKey: "prefs.look.window",
    },
  ]),
  { page: "appearance", anchor: "typographyAdvanced", labelKey: "settings.typographyAdvanced" },
  {
    page: "appearance",
    anchor: "uiFontSize",
    labelKey: "settings.uiFontSize",
    sectionKey: "settings.typographyAdvanced",
    activatorAnchor: "typographyAdvanced",
  },
  {
    page: "appearance",
    anchor: "codeFontSize",
    labelKey: "settings.codeFontSize",
    sectionKey: "settings.typographyAdvanced",
    activatorAnchor: "typographyAdvanced",
  },
  {
    page: "appearance",
    anchor: "fontFamily",
    labelKey: "settings.fontFamily",
    sectionKey: "settings.typographyAdvanced",
    activatorAnchor: "typographyAdvanced",
  },
  {
    page: "appearance",
    anchor: "codeFontFamily",
    labelKey: "settings.codeFontFamily",
    sectionKey: "settings.typographyAdvanced",
    activatorAnchor: "typographyAdvanced",
  },
  {
    page: "appearance",
    anchor: "uiFontWeight",
    labelKey: "settings.uiFontWeight",
    sectionKey: "settings.typographyAdvanced",
    activatorAnchor: "typographyAdvanced",
  },
  // Chat
  {
    page: "appearanceChat",
    anchor: "replyFont",
    labelKey: "pages.simple.look.replyFont",
    keywords: ["font", "carattere", "serif", "risposte"],
  },
  {
    page: "appearanceChat",
    anchor: "textCodeFont",
    labelKey: "settings.textCodeFont",
    keywords: ["font", "mono", "monospace", "codice", "code"],
  },
  {
    page: "appearanceChat",
    anchor: "contentFontSize",
    labelKey: "prefs.look.size",
    sectionKey: "prefs.look.space",
    keywords: ["size", "grandezza", "testo", "text", "font"],
  },
  {
    page: "appearanceChat",
    anchor: "chatColumnWidth",
    labelKey: "prefs.look.chatWidth",
    sectionKey: "prefs.look.space",
    keywords: ["column", "colonna", "width", "reading", "margini", "lettura", "wide", "layout", "full width"],
  },
  // Message box
  {
    page: "appearanceComposer",
    anchor: "contextStyle",
    labelKey: "pages.simple.look.contextStyle",
    sectionKey: "prefs.look.context",
    keywords: ["contesto", "context", "memoria", "token"],
  },
  {
    page: "appearanceComposer",
    anchor: "contextPercent",
    labelKey: "prefs.look.percent",
    sectionKey: "prefs.look.context",
    keywords: ["percentuale", "percent", "contesto", "context"],
  },
  {
    page: "appearanceComposer",
    anchor: "limitsStyle",
    labelKey: "prefs.look.limits",
    keywords: ["limiti", "limits", "anello", "ring", "abbonamento"],
  },
  {
    page: "appearanceComposer",
    anchor: "modelLabel",
    labelKey: "prefs.look.model",
    sectionKey: "prefs.look.modelAndHints",
    keywords: ["modello", "model", "icona", "nome"],
  },
  {
    page: "appearanceComposer",
    anchor: "uiShortcutHints",
    labelKey: "prefs.look.shortcutHints",
    sectionKey: "prefs.look.modelAndHints",
    keywords: ["shortcuts", "keys", "scorciatoie", "tasti", "keycaps"],
  },
  {
    page: "appearanceComposer",
    anchor: "uiComposerHints",
    labelKey: "prefs.look.composerHints",
    sectionKey: "prefs.look.modelAndHints",
    keywords: ["placeholder", "hints", "suggerimenti", "composer"],
  },
];

/** Companion (`CompanionSection.tsx`), desktop only like its page. `pet`
 *  stays as the word people used for it. */
const companionEntries: SettingsSearchEntry[] = only(!isWeb, [
  {
    page: "companion",
    anchor: "companionEnabled",
    labelKey: "companion.enable",
    keywords: ["pet", "mascotte", "mascot", "desktop"],
  },
  ...(["when", "answer", "size", "motion"] as const).map((name) => ({
    page: "companion",
    anchor: `companion${name[0]!.toUpperCase()}${name.slice(1)}`,
    labelKey: `companion.${name}.title`,
    keywords: ["pet"],
  })),
]);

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
 * The full page of each engine: the same handful of rows on all of them (the
 * engine name is
 * the group heading, so a hit reads "Engines › Claude › Official config" and the
 * user picks their engine — the enabled ones come first). The Engines page
 * itself has only tiles, one per engine, and indexes nothing. The row set
 * follows each page's own composition:
 *   - dsh has no Official config row (no native config file) and keeps its bin picker
 *     inside Local host, behind the collapsed Connection settings card;
 *   - codex has one path row (Config directory) instead of a bin override;
 *   - local has a models folder instead of Official config, Custom models and channels;
 *   - pi/omp add Subscription auth / API Key / Custom providers, whose rows are user data
 *     and whose headings are the searchable setting.
 */
function cliPageEntries(engine: EngineId): SettingsSearchEntry[] {
  const rows: {
    anchor: string;
    labelKey: string;
    activatorAnchor?: string;
  }[] = [];
  if (engine === "local") {
    return [
      { page: "cli:local", anchor: "cliBinPath", labelKey: "pages.engines.local.program" },
      { page: "cli:local", anchor: "localModelsDir", labelKey: "pages.engines.local.folder" },
    ];
  }
  if (engine !== "dsh") {
    rows.push({ anchor: "cliOfficial", labelKey: "settings.cliOfficial" });
  }
  if (engine === "codex") {
    rows.push({ anchor: "cliHomePath", labelKey: "settings.cliCustomHome" });
  } else if (engine !== "dsh") {
    rows.push({ anchor: "cliBinPath", labelKey: "settings.cliCustomPath" });
  }
  if (engine === "claude" && !isWeb) {
    rows.push({ anchor: "claudeBrowser", labelKey: "pages.engines.browser.name" });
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
  if (engine === "codex" && !isWeb) {
    rows.push({ anchor: "codexAuth", labelKey: "shell.auth.codex.title" });
  }
  rows.push({ anchor: "cliChannels", labelKey: "settings.cliChannels" });
  return rows.map((row) => ({ page: `cli:${engine}`, ...row }));
}

/** Agents (`BotsPane.tsx`): its two groups, the user's agents and the
 *  ready-made ones. Prompts (`PromptsPane.tsx`) indexes nothing — its list
 *  is the user's own prompts, so the page is reachable by title alone. */
const agentsEntries: SettingsSearchEntry[] = [
  {
    page: "agents",
    anchor: "custom",
    labelKey: "pages.agents.mine",
  },
  {
    page: "agents",
    anchor: "builtIn",
    labelKey: "pages.agents.ready",
  },
];

/** Projects: the groups and the projects without one (`WorkspacesSection.tsx`),
 *  and the allowed folders of the third tab; their rows are the user's own.
 *  The web bridge never routes `grant_root`, so that page and its entry do not
 *  exist there. */
const workspaceEntries: SettingsSearchEntry[] = [
  {
    page: "workspaces",
    anchor: "workspaceGroups",
    labelKey: "settings.workspaceGroups",
  },
  { page: "workspaces", anchor: "projects", labelKey: "settings.projects" },
  ...only(!isWeb, [{ page: "grantedRoots", anchor: "grantedRoots", labelKey: "settings.grantedRoots" }]),
];

export const builtinSearchEntries: SettingsSearchEntry[] = [
  ...generalEntries,
  ...appearanceEntries,
  ...companionEntries,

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
    labelKey: "pages.simple.network.proxyOn",
    sectionKey: "settings.proxy",
  },
  {
    page: "proxy",
    anchor: "proxyAddress",
    labelKey: "pages.simple.network.proxyAddress",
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
