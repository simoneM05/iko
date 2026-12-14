# Audit del frontend e piano di riscrittura della UI

Stato: ramo `dev`, 2026-12-14. Solo lettura (grep/find/sed), nessuna build.
Obiettivo deciso: UI rifatta da zero (shell, design system, componenti), backend/IPC e logica di dominio restano.
Layout deciso: tre zone `progetti→conversazioni | conversazione | un pannello destro (Modifiche / Terminale / File, chiuso di default)`, UI in italiano.

---

## 1. Numeri di partenza

| Pacchetto | file .ts/.tsx (no test) | di cui .tsx | righe | ruolo |
|---|---|---|---|---|
| `packages/chat` | 182 | 71 | 40 662 | store sessioni, streaming, timeline, composer, sidebar, layout pagina |
| `packages/settings` | 69 | 52 | 17 158 | pagina impostazioni (overlay su `/settings`) |
| `packages/ui` | 64 | 37 | 7 643 | kit di base + `theme.css` / `typography.css` |
| `packages/files` | 30 | 13 | 5 488 | albero file, editor CodeMirror, anteprime |
| `packages/i18n` | 3 | 0 | 5 180 | `en.ts` / `it.ts` (~2 556 righe ciascuno) |
| `packages/ipc` | 39 | 0 | 5 110 | `ipc.ts` (1 907 righe, `export const ipc = {…}` a riga 1336), eventi, registri |
| `packages/git` | 17 | 12 | 4 527 | pannello modifiche, diff, worktree |
| `packages/agents` | 22 | 8 | 3 943 | bot, prompt, skill |
| `packages/mcp` | 14 | 7 | 3 274 | sezione MCP, conferma probe |
| `packages/terminal` | 15 | 5 | 2 459 | xterm, dock, apri-con, launch script |
| `packages/workbench` | 15 | 2 | 1 767 | scorciatoie, font, titlebar, superfici centrali |
| `packages/pet` | 6 | 2 | 766 | animaletto overlay |
| `packages/themes` | 3 (+9 JSON) | 0 | 424 | temi JSON → variabili CSS |
| `apps/desktop/src` | 22 | — | — | solo entry, crash, status bar, dialog host, ponti MCP-server |

`apps/desktop/src/features/**` contiene **quasi solo test** (262 file `*.test.*`): il codice vero è nei pacchetti, i test stanno nell'app perché `vitest.config.ts` include solo `src/**/*.{test,spec}.{ts,tsx}`.

---

## 2. Punti di ingresso

```
apps/desktop/index.html
 └─ src/main.tsx            boot(): import "@thock/ipc/engine-compat" (polyfill, PRIMO), "./index.css",
                            installCryptoRandomUUIDPolyfill(), installClipboardPolyfill(),
                            installReactScanHook() → import("./bootstrap") dinamico (React non va caricato prima di react-scan)
     └─ src/bootstrap.tsx   startApp(): installTauriUnlistenGuard(), initializePerformancePreference(),
                            installGlobalCrashHandlers(), applyAppearance(readCachedAppearance()) prima del primo paint,
                            applyFontPreferences(readCachedFontPreferences()), ipc.getAppSettings() → tema/font/lingua/notifiche,
                            hydrateFileTreePreferences(), createRoot(<AppCrashBoundary><App/></AppCrashBoundary>), preloadKatex()
         └─ src/App.tsx     App: hash "#/pet-overlay" → <PetOverlayApp/> altrimenti <MainApp/>; sempre <NativeTitleTooltip/>
                            MainApp: effetti globali (bindThemeChangePersistence, bindSystemThemeSync, installCloseConfirm,
                            startShortcutRuntime, startMcpServerRequests, announceReleaseAfterUpgrade, autostart web access)
                            <LazyMotion><HashRouter>
                               <ChatPage statusBar={<AppStatusBar/>}/>   ← sempre montata
                               <CommandPalette/>
                               <Routes><Route path="/settings" element={<SettingsPage/> (lazy)}/></Routes>
                            </HashRouter>
                            <GrantAccessDialogHost/> <CredentialConsentDialogHost/> <McpProbeConfirmHost/>
                            <CloseConfirmDialogHost/> <ShortcutsGuideModal/> <PetRuntime/></LazyMotion>
```

Routing: `react-router-dom` `HashRouter` con **una sola rotta** (`/settings`, overlay modale sopra la chat). Tutto il resto (conversazioni, diff, note di rilascio, file aperti) è stato nello store, non nell'URL. `SettingsPage` usa `?page=<key>` e `navigate("/")` per chiudere.

`main.tsx`, `bootstrap.tsx` e gli effetti di `MainApp` sono **da tenere** quasi identici: cambia solo cosa viene montato al posto di `<ChatPage/>`.

---

## 3. Stato: store, hook, contesti

### 3.1 Store zustand (16)
| Store | File | Note |
|---|---|---|
| `useChatStore` | `packages/chat/src/features/chat/store.ts` (222 righe) + `store/*.ts` | il cuore: `bySession`, `active`, `openTabs`, `engines`, coda, permessi, bozze. Azioni composte da `createTabActions` (`store/tabs.ts`), `sessions.ts` (1 559), `messaging.ts` (1 145), `engine-events.ts` (1 979), `stream.ts` (649), `workspaces.ts`, `plan-review.ts`, `ask-loop.ts`, `attachments.ts`, `composer.ts`, `permissions.ts`, `persistence.ts`, `preferences.ts` |
| split | `packages/chat/src/features/chat/split/store.ts` | albero dei riquadri divisi (`tree.ts`), drag (`drag.tsx`) |
| `useFilesStore` | `packages/files/src/features/files/store.ts` | file aperti, `joinPath` |
| tree prefs | `packages/files/src/features/files/tree-preferences.ts` | |
| `useGitStore` | `packages/git/src/features/git/store.ts` | `statusByWorkspace`, `diffView`, `refresh` |
| worktree | `packages/git/src/features/worktree/store.ts` | |
| `useTerminalStore` | `packages/terminal/src/features/terminal/store.ts` | `toggle`, sessioni pty |
| bot / selected-bot / memory / prompt | `packages/agents/src/features/bots/*.ts`, `prompts/prompt-store.ts` | |
| mcp probe / panel | `packages/mcp/src/features/mcp/probe-store.ts`, `panel.ts` | |
| shortcuts / notes-tab | `packages/workbench/src/features/shortcuts/store.ts`, `update/notes-tab.ts` | |
| root cache | `packages/ui/src/components/application/ai-chat/create-root-cache-store.ts` | fabbrica |

### 3.2 Hook adattatori (store → props della pagina)
Sono la cucitura dove la nuova UI si aggancia. Restituiscono dati + handler, non JSX:
- `useChatSidebar({sessionById, threadStreaming, threadRetrying, collapseSidebarOnMobile, composerInputRef, setDialog})` → `repos`, `sections`, `archivedRepos`, `handleThreadSelect`, `handleNewSession`, `handleAddWorkspace`, `handleNewWorktree`, … (`use-chat-sidebar.ts`, 516 righe)
- `useChatTabs({setDialog})` → `tabItems`, `activeTabKey`, `sessionById`, `threadStreaming`, `openFiles`, `diffView`, `notesOpen`, … (`use-chat-tabs.ts`, 504)
- `useLayoutPanels()` → larghezze/collassi sidebar e pannello (`use-layout-panels.ts`), `resolvePanelLayout()` (`panel-layout.ts`)
- `useChatPageLifecycle`, `useChatShortcutHandlers`, `useLayoutCommands` (`use-chat-page-effects.ts`)
- `useComposerActions`, `useComposerImages`, `useComposerFileDrop`, `useEngineModels`, `useBranchSwitcher`, `useTabModelDisplay` (`features/chat/components/use-*.ts`)
- `useComposerPickers`, `useResizableComposer`, `useComposerInputHandle`, `useSidebarState` (`components/application/ai-chat/use-*.ts`)
- `useScrollFollow`, `useTailPin`, `useLoadEarlier`, `useAnchorRailScroll`, `useLiveReveal` (timeline)
- `useComposerBridge()` (`split/composer-bridge`): ref del composer "del riquadro con il fuoco"

Difetto da sapere: `setDialog` (tipo `ChatPageDialog` in `ChatPageDialogs.tsx`) entra negli hook, quindi gli hook conoscono l'elenco dei dialoghi della pagina vecchia. Va tenuto il tipo e riscritto solo l'host.

### 3.3 Context React (8)
`SessionScope`/`useScopedSession` (`split/session-scope.tsx`), `SplitDragProvider` (`split/drag.tsx`), `TimelineVisibleContext` (`components/timeline-visibility.ts`), filtro motore sidebar (`ai-chat/session-engine-filter.ts`), più contesti interni ai primitivi `input.tsx`, `select.tsx`, `dropdown.tsx`, `settings-rows.tsx`.

### 3.4 Registri (estensioni interne) — `packages/ipc/src/registry.ts`
`Registry<T>` + `useRegistry`; istanze `settingsSectionRegistry` (`SettingsSectionDef`: key, label(), icon, group, order, component), `panelTabRegistry` (`PanelTabDef`: id, label(), icon, component `{workspacePath}`), `commandRegistry` (`CommandDef`).
Registrazioni: `packages/chat/src/features/chat/panel-tabs.tsx` (files → `FilesPanel`, changes → `ChangesPanel`, import per effetto collaterale da `ChatPage.tsx`), `packages/settings/src/features/settings/sections.tsx` (general, proxy, workspaces, archivedSessions, agents, prompts, webAccess, shortcuts, skills, mcp, mcpServer, pet, about, diagnostics, `cli:<engine>`), `packages/chat/src/features/commands/builtins.ts`, `use-chat-page-effects.ts`.
**Da tenere**: la nuova shell legge gli stessi registri.

---

## 4. IPC

- `packages/ipc/src/ipc.ts`: oggetto `ipc` (172 `invoke`), `transport.ts` sceglie Tauri `invoke` o il ponte web LAN (`isWeb` da `platform.ts`).
- `events.ts`: `listenEngineEvents`, `listenSessionsChanged`, `listenSettingsChanged`, `listenScanProgress`, `listenTerminalOutput`, `listenCliUpdateProgress`; `hooks/use-tauri-event.ts`.
- Altri moduli usati dalla UI: `grant.ts`, `credential-consent.ts`, `close-confirm.ts`, `crash.ts`, `storage.ts`, `clipboard.ts`, `platform.ts` (`openExternal`, `getAppVersion`), `hooks/use-copied.ts`, `hooks/use-throttled.ts` (`useLiveMarkdownText`), `hooks/throttled-text.ts`, `version/changelog.ts` (`CHANGELOG_DATA`).
- Chi chiama `ipc.*` direttamente: **31 file .tsx** (settings 13, chat 8, app 3, git 2, pet 2, terminal 2, mcp 1) e 41 file .ts. I .tsx che chiamano IPC sono il punto dove la riscrittura rischia di perdere comportamento: nella nuova UI le chiamate vanno spostate in hook/azioni .ts, mai nei componenti.

---

## 5. Kit UI attuale (`packages/ui`)

Non è shadcn né Radix. È un kit **derivato da Untitled UI React + "Board UI" Figma**, costruito su `react-aria-components` solo in parte, più molto HTML nativo:
- `components/base/`: `buttons/button.tsx` (Primary/Secondary/Ghost/Danger × md/sm/xs, HTML `<button>`), `buttons/icon-button.tsx`, `input/{input,textarea,label,hint-text}.tsx` (React Aria), `select/select.tsx`, `dropdown/dropdown.tsx` + `menu-styles.ts`, `switch/switch.tsx`, `checkbox/checkbox.tsx` + `checkbox-glyph.tsx`, `tooltip/tooltip.tsx`, `tooltip/native-title-tooltip.tsx` (globale), `tabs/pill-tab.tsx`, `chips/chip.tsx`, `kbd.tsx`, `empty-state.tsx`, `action-feedback.tsx`, `image-lightbox.tsx`, `remote-image.tsx`, `find-panel/find-only-panel.tsx`.
- `components/dialogs.tsx`: `ModalShell`, `PromptDialog`, `ConfirmDialog`, `ConfirmPopover` su `<dialog>` nativo (`utils/modal-dialog.ts`: `showModalDialog`) + React Aria `Modal/ModalOverlay/Dialog`.
- `components/context-menu.tsx`, `utils/use-dismiss-on-outside-press.ts` (popover fatti a mano).
- `components/application/`: `agent-avatar/*` (animazione volto), `agent-log`, `agent-thinking`, `task-list` (`StepRow`), `collapsible`, `settings/settings-rows.tsx`, `settings/local-only-notice.tsx`, `theme/{accent-gloss,custom-color-picker}.tsx`, `ai-chat/workspace-sortable-list.tsx`, `multi-agent-chat/*`.
- `utils/cx.ts`: `cx`/`sortCx` su `extendTailwindMerge` con l'elenco delle classi `text-<stile>` di `typography.css`.
- `apps/desktop/components.json` dice shadcn "new-york" ma **non c'è nessun componente shadcn**: è un residuo.

Uso di React Aria: 29 import in 24 file (13 dentro `ui`, 11 in chat/git/terminal: `Focusable`, `Button`, `Switch`, `Checkbox`, `Modal`…). Uso di `motion/react`: 11 import.

Consumatori di `@thock/ui` (file): chat 57, settings 51, git 12, agents 11, files 10, mcp 8, terminal 4, app 4, workbench 2. Moduli più importati: `utils/cx` 91, `buttons/button` 49, `dialogs` 40, `settings-rows` 28, `input` 25, `switch` 19, `engine-icon` 17, `tooltip` 13, `empty-state` 13, `action-feedback` 13.

---

## 6. Icone

- **lucide-react**, importato **per file profondo**: `import Copy from "lucide-react/dist/esm/icons/copy"` (383 import, **126 icone distinte**, in 122 file). Dichiarazione dei tipi in `apps/desktop/src/types/lucide-icons.d.ts`. Solo 3 file importano dal barile (`import type { LucideIcon }`). Le più usate: `x` 23, `check` 18, `chevron-down` 17, `trash-2` 16, `plus` 16, `search` 15, `refresh-cw` 14, `chevron-right` 13, `copy` 12, `pencil` 11.
- **@lobehub/icons-static-svg** (39 import, 3 file in `packages/settings`: `providerPresets.ts`, `piFamilyAuthCatalog.ts`, `PiFamilyCustomSection.tsx`): loghi dei provider.
- **Asset propri** in `packages/ui/src/assets/model-icons/*.svg|png` (19 loghi) usati da `foundations/icons/engine-icon.tsx` + `engine-brands.ts` + `hermes-glyph.ts`.
- **SVG inline** in 10 file: `foundations/icons/chevrons.tsx`, `engine-icon.tsx`, `checkbox-glyph.tsx`, `tooltip.tsx`, `native-title-tooltip.tsx`, `agent-thinking.tsx`, `agent-log.tsx`, `chat/.../repo-tree.tsx`, `ai-chat-composer.tsx`, `RunStatusStrip.tsx`.
- Icone dei file: `packages/files/src/features/files/fileIcons.ts` (`getFileTreeIconSvg`).
- I temi hanno token `icon-size` e `icon-stroke`.

Proposta: **un solo set per le icone d'interfaccia = lucide** (già al 95 %), servito da un unico modulo `packages/ui/src/kit/icon/icons.ts` che ri-esporta le ~126 icone usate con i nomi lucide originali e un componente `<Icon name size stroke>` che legge `--thock-icon-size` / `--thock-icon-stroke`. I loghi dei marchi (lobehub + model-icons) restano un secondo insieme separato, `kit/brand/`, perché non sono icone d'interfaccia. Gli SVG inline vanno sostituiti con lucide o spostati in `kit/icon/custom/`.

---

## 7. Stile

Catena dei file CSS:
```
apps/desktop/src/main.tsx
 └─ src/index.css (605)        @layer; @import @fontsource-variable/* (12 famiglie, una per tema); classi .pet-*; resto app
     └─ src/styles/globals.css (499)
          @import "tailwindcss"                       (Tailwind v4, plugin @tailwindcss/vite in vite.config.ts; nessun tailwind.config)
          @import "@thock/ui/styles/theme.css"        (851 righe: @theme primitive+rampe, token semantici :root/.dark, @theme inline)
          @import "@thock/themes/thock-mapping.css"   (132: :root[data-thock-theme] { --color-* : var(--thock-*) })
          @import "@thock/ui/styles/typography.css"   (326: stili di testo → utility text-<stile>)
          @source "../../../../packages"             (Tailwind deve scansionare i pacchetti)
          @source streamdown/@streamdown/*            (anteprima markdown dei file)
          ponte token shadcn (--background, --foreground…) per streamdown
```
Temi: `packages/themes/src/themes/*.json` (9: carta, classico-chiaro, classico-scuro, colorway, grafite, industriale, nebbia, notte, rack), forma `ThockTheme` con `THOCK_TOKEN_SPEC` (≈40 token: bg, side, surface, raised, bubble, sel, text, soft, muted, accent, warn, ok, line, radius, panel-radius, gap, row-h, read-size, font-ui/head/read/mono, icon-size, icon-stroke, kbd-*) in `thock-themes.ts`.
Applicazione: `theme.ts` `applyAppearance(settings)` → scrive `--thock-<token>` su `<html>` + `data-thock-theme` + classe `.dark` → `thock-mapping.css` li travasa nei token semantici di `theme.css` → utility Tailwind (`bg-background-primary-default`, `text-text-secondary`, `border-separator-border`…). Cache: `readCachedAppearance()` in localStorage `thock:appearance`. Il tema "classico" non mette l'attributo e usa i valori base di `theme.css`.
Font utente: `packages/workbench/src/features/settings/font.ts` (`applyFontPreferences`) scrive `--font-inter`/`--font-mono-source` inline.

Accoppiamento: **1 961 occorrenze** di classi semantiche (`text-text-tertiary` 327, `text-text-secondary` 279, `text-text-primary` 276, `text-foreground-icon-secondary` 112…) in 204 file .tsx con `className`. Il vocabolario dei token di `theme.css` è quindi l'API di fatto della UI vecchia.

Proposta: il nuovo design system usa **direttamente i token `--thock-*`** (già il vocabolario del design deciso) come `@theme inline` con nomi corti (`bg-surface`, `text-soft`, `border-line`, `rounded-ui`, `h-row`). `thock-mapping.css` + `theme.css` restano finché esiste UI vecchia; il tema "classico" va tradotto in un JSON come gli altri, così tutti i temi passano dallo stesso percorso.

---

## 8. i18n

`packages/i18n/src/index.ts` (i18next + react-i18next, lingue `it`/`en`, `LANGUAGE_STORAGE_KEY = "thock.language"`, `normalizeLanguagePreference`, `resolveLanguage`), bundle `messages/it.ts` e `messages/en.ts`. Uso: `useTranslation()` → `t("chat.expandSidebar")`.
Terminologia oggi in `it.ts`: "sessione/Sessione" 70 righe, "conversazione" 18, "workspace/area di lavoro" 51. Il cambio a "progetto/conversazione" si fa **solo sui valori di `it.ts`** (chiavi invariate) e per le chiavi nuove della shell si apre uno spazio `shell.*`. Test esistente: `apps/desktop/src/i18n/*.test.ts` e `tests/boot-locale.test.ts`.

---

## 9. Viste attuali e loro composizione

```
ChatPage (packages/chat/src/features/chat/ChatPage.tsx, 335)
├─ ChatSidebarFrame (150) ──> AiChatSidebar (components/application/ai-chat/ai-chat-sidebar.tsx, 262)
│     ├─ WorkspaceSection / ArchivedSection (workspace-sections.tsx, 376) ──> workspace-sortable-list (ui)
│     ├─ SessionSearchPalette (565), SessionEngineFilterMenu, sidebar-chrome.tsx, workspace-context-menu.tsx
│     └─ ChatActiveMonitor (106)
├─ SessionTabStrip (+ SessionTab, TabStripContextMenu, use-tab-drag-reorder)   ← schede di conversazioni
│     └─ actions: ChatPanelHeader (105) ──> HeaderOpenActions (terminal), selettore scheda pannello
├─ ErrorBanner
├─ ChatCenterPane (147)
│     ├─ SplitLayout (split/SplitLayout.tsx, 424) ──> per riquadro: SessionScope + ChatConversation
│     ├─ DiffView (git) se diffView
│     ├─ EditorPane (files, lazy) per file aperti
│     └─ ReleaseNotesPane (workbench)
├─ ChatSidePanel (97) ──> panelTabRegistry: FilesPanel | ChangesPanel
├─ TerminalDock (terminal) in basso
├─ ChatPageDialogs (218): WorkspaceEngineDialog, WorktreeCreateDialog, DeleteWorktreeDialog, …
└─ statusBar = AppStatusBar (apps/desktop)
```

### 9.1 Pipeline dei messaggi (streaming → schermo)
```
Rust engine → evento Tauri → packages/ipc/src/events.ts listenEngineEvents(cb)
  → store/sessions.ts (riga ~848, init) → store/engine-events.ts handleEngineEvents(events, deps)
      bindRunLifecycle / replayBufferedEngineEvents / patchGrantBySeq / patchQuestionByRequestId …
  → store/stream.ts (runRouting, settledRuns, routeRun, EMPTY_SESSION) → useChatStore.bySession[sessionKey(engine,id,path)].messages (Message[] da @thock/ipc, campo live)
  → components/ChatConversation.tsx (683) sottoscrizione ad alta frequenza
  → components/MessageTimeline.tsx (1 390): @tanstack/react-virtual,
       createTimelineRowsBuilder() / buildRows(messages) (timeline-rows.ts) → TimelineRow[] (messaggio | process)
       memoizeMessageHistory (riferimenti stabili per i messaggi finiti)
       ├─ messaggio assistente → Markdown.tsx (640): react-markdown + remark-gfm + remark-math + remarkDisplayMath
       │     + remarkGithubAlerts; splitMarkdown (markdown-chunks.ts), planLiveMarkdown (live-markdown.ts),
       │     useLiveReveal → stream-reveal.ts / reveal-plan.ts / reveal-text.tsx (animazione separata dal testo),
       │     useLiveMarkdownText (ipc/hooks/use-throttled), cached-highlight.ts (lowlight), lazy-katex.ts, long-fence.ts,
       │     markdown-url.ts, FileLinkContextMenu, RemoteImage
       ├─ righe strumenti → ProcessDisclosure.tsx (617) → StepRow (ui task-list) + ToolPayloadViewer (525),
       │     agent-task-steps.ts (839), edit-line-stats.ts
       ├─ GrantCard, QuestionCard (548), PlanReviewCard, MessageImages, CollapsibleMessage, response-check-badge
       └─ MessageAnchorRail, ConversationToc, ScrollControl, FindOnlyPanel, AgentThinking
  → components/ConversationFooter.tsx (653): RunStatusStrip (918), QuestionDock, PlanReviewDock, MessageQueue,
       ContextSegment (agent-limits-card), anteprime allegati
```
I file `.ts` di questa catena (`timeline-rows`, `live-markdown`, `markdown-chunks`, `stream-reveal`, `reveal-plan`, `cached-highlight`, `memoize-message-history`, `timeline-anchors`, `use-scroll-follow`, `use-live-reveal`) sono **logica da tenere**: hanno test node in `apps/desktop/tests/*.test.ts` e coprono gli invarianti di AGENTS.md ("Conversation performance and integrity"). Va riscritto solo il JSX attorno.

### 9.2 Composer
`components/application/ai-chat/ai-chat-composer.tsx` (630) → `ComposerEditable` (contenteditable con tag file, `file-tags.ts` 391), `ComposerToolbar`, `ComposerPickerMenus`/`composer-picker-menu.tsx`, `AddMenu`, `PermissionMenu`, `cli-menu.tsx` (668), `engine-model-panel.tsx` (721), `effort-slider`/`effort-flame` (402), `bot-menu`, `branch-menu`, `project-folder-menu`, `file-mention-menu` + `apps/desktop/src/components/application/ai-chat/mention-files.ts`, `slash-commands.ts`, `message-queue.tsx`, `composer-resize-handle` + `use-resizable-composer.ts` (451). Stato: `store/composer.ts`, `store/attachments.ts`, `prompt-history.ts`. Ref imperativo `ComposerInputHandle`.

### 9.3 Pannelli destri
- Modifiche: `packages/git/src/features/git/ChangesPanel.tsx` → `ChangesPanelHeader`, `GitTreeRow` (virtualizzato, `git-tree.ts`), `CommitFooter`, `ChangesFileContextMenu`, `NotRepoState`, `StatusErrorState`; il diff si apre al centro (`DiffView.tsx`).
- File: `packages/files/src/features/files/FilesPanel.tsx` → `FileTree` → `FileTreeBody`/`FileTreeRow`/`FileTreeContextMenu`/`FileTreeOverlays`, `useFileTreeVirtualList`, `useFileTreeOperations`; editor `EditorPane.tsx` (CodeMirror), `MarkdownPreview` (streamdown), `HtmlPreview` (origine isolata: vincolo di sicurezza).
- Terminale: `packages/terminal/src/features/terminal/TerminalDock.tsx` (dock in basso, non scheda) → `TerminalView.tsx` (xterm + addon-fit/webgl via `xterm-loader.ts`), `sessions.ts`, `input-bridge.ts`.

### 9.4 Impostazioni e dialoghi
`SettingsPage.tsx` + `components/application/settings/settings-shell.tsx`: barra a sinistra raggruppata da `settingsSectionRegistry` (gruppi system/cli/workspace/capabilities/misc), `settings-search.ts`. 52 .tsx, 13 dei quali chiamano `ipc` direttamente. Righe con `SettingsRow*` da `ui/application/settings/settings-rows.tsx`.
Dialoghi: host globali in `apps/desktop/src/components/dialog-hosts.tsx` (`GrantAccessDialogHost`, `CredentialConsentDialogHost`, `CloseConfirmDialogHost` su `ConfirmDialog`), `McpProbeConfirmHost`, `ShortcutsGuideModal`, `CommandPalette` (`features/commands/CommandPalette.tsx`), `ChatPageDialogs`. 37 file usano `@thock/ui/components/dialogs`.
**Vincolo di sicurezza**: grant, consenso credenziali e conferma probe MCP non possono sparire né cambiare semantica durante la riscrittura (vedi AGENTS.md).

---

## 10. Mappa delle dipendenze (file → file)

Pacchetti (da `.dependency-cruiser.cjs`, `ALLOW`, chiusura transitiva):
```
i18n → (niente)
ui → i18n                 ipc → i18n
themes → ipc
workbench → ipc, ui, themes
files, mcp, browser*, mission* → workbench          (*solo nelle regole, pacchetti rimossi)
git, terminal, agents → files
chat → git, terminal, agents, mcp
pet → chat
settings → pet
app (apps/desktop/src fuori dalle regex) → settings  (cioè tutto)
regola extra: packages/** non importa mai apps/**
```
Baseline `.dependency-cruiser-known-violations.json`: **0 violazioni**. Attenzione: le regex `PACKAGES` assegnano cartelle di `apps/desktop/src/` a pacchetti (`components/base/`, `hooks/`, `utils/` → ui; `lib/` → ipc; `features/chat/` → chat; `features/settings/` → settings…). Una cartella nuova in `apps/desktop/src/` con quei nomi cambia layer senza volerlo; `shell/` ricade in `app`.

File principali:
```
main.tsx → @thock/ipc/{engine-compat,clipboard,id,react-scan}, index.css, bootstrap.tsx
bootstrap.tsx → App.tsx, @thock/i18n, @thock/ipc, @thock/themes/theme, @thock/workbench/.../font,
                @thock/files/.../tree-preferences, @thock/chat/.../store, .../notifications, .../lazy-katex, components/crash/AppCrashBoundary
App.tsx → @thock/chat/.../ChatPage, components/application/app-status-bar, @thock/chat/.../commands/CommandPalette,
          @thock/themes/theme, features/update/upgrade-announcement, components/dialog-hosts, @thock/mcp/.../McpProbeConfirmHost,
          @thock/workbench/.../shortcuts/runtime, @thock/settings/.../ShortcutsGuideModal, @thock/settings/.../SettingsPage (lazy),
          @thock/pet/.../{PetOverlayApp,PetRuntime}, features/mcp-server/desktop-requests, @thock/ui/.../native-title-tooltip
ChatPage.tsx → store, SessionTabStrip, ErrorBanner, use-layout-panels, use-chat-page-effects, use-chat-tabs, use-chat-sidebar,
               ChatPageDialogs, ChatPanelHeader, ChatSidebarFrame, ChatSidePanel, ChatCenterPane, split/drag, split/composer-bridge,
               panel-layout, panel-tabs (effetto), @thock/terminal/.../TerminalDock+store, @thock/git/.../store, @thock/workbench/.../titlebar
ChatCenterPane.tsx → split/SplitLayout, @thock/git/.../DiffView, @thock/workbench/.../ReleaseNotesPane, timeline-visibility
SplitLayout.tsx → split/{tree,store,drag,session-scope}, components/ChatConversation
ChatConversation.tsx → MessageTimeline, ConversationFooter, ai-chat-composer, add-menu, permission-menu, use-composer-actions,
                       use-composer-images, use-engine-models, use-branch-switcher, use-tab-model-display, store/stream, usage, context-window-memory
MessageTimeline.tsx → timeline-rows, timeline-anchors, ProcessDisclosure, GrantCard, QuestionCard, PlanReviewCard, MessageImages,
                      CollapsibleMessage, MessageAnchorRail, ConversationToc, use-scroll-follow, use-load-earlier, @thock/agents/.../bot-*,
                      @thock/files/.../store, @thock/ui/.../{agent-thinking,find-only-panel}, @thock/workbench/.../shortcuts/runtime
Markdown.tsx → react-markdown, remark-*, live-markdown, markdown-chunks, reveal-text, use-live-reveal, cached-highlight, lazy-katex,
               long-fence, markdown-url, FileLinkContextMenu, open-chat-file, @thock/ipc/hooks/{use-copied,use-throttled}
ProcessDisclosure.tsx → timeline-rows, ToolPayloadViewer, use-live-reveal, reveal-text, @thock/ui/.../task-list, @thock/files/.../fileIcons
ConversationFooter.tsx → RunStatusStrip, QuestionDock, PlanReviewDock, message-queue, agent-limits-card, use-composer-file-drop, usage-breakdown
ai-chat-composer.tsx → composer-editable, composer-toolbar, composer-picker-menus, use-composer-pickers, use-resizable-composer,
                       project-folder-menu, composer-bot-chip, proxy-toggle, @thock/ipc (+events), @thock/ui/.../tooltip
ChatSidePanel.tsx → panel-tabs, use-panel-tabs → @thock/ipc/registry → FilesPanel | ChangesPanel
ChatSidebarFrame.tsx → ai-chat-sidebar → workspace-sections, session-search-palette, session-engine-filter-menu, sidebar-types
store.ts → store/{tabs,sessions,messaging,engine-events,stream,workspaces,persistence,permissions,plan-review,…} → @thock/ipc, @thock/ipc/events
```

---

## 11. Test che toccano la UI

- Vitest (`apps/desktop/vitest.config.ts`, jsdom, `src/test-setup.ts` con polyfill localStorage): **262 file**, 143 `.test.ts` (logica) e **119 `.test.tsx`, di cui 118 montano componenti** con `createRoot`/`act`. Distribuzione: `features/chat` 43 + `features/chat/components` 41 + `split` 3 + `store` 10, `features/settings` 27, `components/application/ai-chat` 24, `lib` 24, `features/files` 20, `features/mcp` 9, `features/git` 8, altri.
- Test che leggono file sorgente: `Markdown.test.tsx`, `HeaderOpenActions.test.tsx`, `fork.test.ts`, `thock-themes.test.ts` (controlla che ogni font dei temi sia importato in `index.css`), `engine-compat.test.ts`.
- Node test (`pnpm test:node`, `apps/desktop/tests/*.test.ts`, 7 file): `stream-reveal`, `throttled-text`, `cached-highlight`, `chat-performance` (timeline-rows, timeline-anchors), `boot-locale`, `pi-request-payload`, `platform-build`. **Non toccano JSX**: restano verdi se la logica resta.
- `apps/desktop/tests/browser/*.html|tsx` (~30 banchi manuali, README): montano componenti vecchi; vanno riscritti o ritirati insieme al componente.
- `pnpm check:deps` è la terza guardia.

---

## 12. Piano di riscrittura

### 12.1 Strategia: strangler, non big bang
Raccomandazione: **strangler con interruttore**. Motivi: 40k righe in `chat` con invarianti di streaming coperti da test; 118 test di rendering; vincoli di sicurezza nei dialoghi. Un big bang lascerebbe l'app rotta per settimane e farebbe sparire i test proprio quando servono. Con lo strangler la nuova shell vive accanto alla vecchia, si sceglie con un flag, e la vecchia si cancella solo quando la nuova copre tutto.

Interruttore: chiave localStorage `thock.ui` (`"nuova"`/`"classica"`) letta in `App.tsx` → `<NuovaShell/>` oppure `<ChatPage/>`; nessuna impostazione backend finché è sperimentale. Default `classica` fino al passo 8.

### 12.2 Cosa resta intatto
- `packages/ipc` tutto (incluso `registry.ts`), `crates/*`, `src-tauri`.
- Store e logica: `packages/chat/src/features/chat/store/**`, `store.ts`, `split/store.ts`+`tree.ts` (finché servono), tutti i `.ts` non JSX di `features/chat` (usage, run-activity, notifications, prompt-history, fork, response-check, auto-compact-context, pending-interactions, focus-composer, workspace-avatars…) e della pipeline 9.1.
- Hook adattatori di 3.2 (`useChatSidebar`, `useChatTabs`, `useLayoutPanels`, `useComposer*`, `useScrollFollow`, `useLiveReveal`…). Se un hook è troppo legato al vecchio layout, se ne scrive uno nuovo accanto, non si modifica quello vecchio.
- Store e `.ts` di files/git/terminal/agents/mcp/workbench; `TerminalView.tsx` + `xterm-loader.ts`, `EditorPane.tsx` (CodeMirror) e `HtmlPreview.tsx` si **incapsulano**, non si riscrivono (sono integrazioni, non design).
- `packages/themes` (JSON + `applyAppearance`), `packages/i18n` (struttura).
- `main.tsx`, `bootstrap.tsx`, effetti di `MainApp`, dialog host di sicurezza (si ridisegnano, non si cambia la logica).

### 12.3 Cosa si sostituisce
Shell e layout (`ChatPage`, `ChatSidebarFrame`, `ChatCenterPane`, `ChatSidePanel`, `ChatPanelHeader`, `SessionTabStrip`, `TerminalDock` come dock), sidebar (`ai-chat-sidebar` e figli), timeline JSX (`MessageTimeline`, `ProcessDisclosure`, card), `Markdown.tsx` (solo il JSX/`components`), composer (`ai-chat-composer` e menu), pannelli Modifiche/File (JSX), impostazioni (JSX delle sezioni), tutto `packages/ui/src/components/**`, `theme.css`, `typography.css`, `thock-mapping.css`, `components.json`.
Da decidere con il proprietario: schede multiple (`openTabs`, `SessionTabStrip`) e split (`SplitLayout`) **non esistono** nel layout a tre zone deciso. La nuova shell mostra una sola conversazione (`active`); lo store continua a gestire `openTabs` senza mostrarli; rimozione del codice solo dopo il passo 8.

### 12.4 Nuova struttura delle cartelle
```
packages/ui/src/kit/                 ← design system nuovo, stesso pacchetto @thock/ui (layer 1, nessuna regola nuova)
  tokens.css                         @theme inline su --thock-* (bg-surface, text-soft, border-line, rounded-ui, h-row…)
  icon/icons.ts, icon/Icon.tsx       unico punto lucide; icon/custom/ per gli SVG propri
  brand/                             loghi motori e provider (model-icons + lobehub)
  primitives/                        Button, IconButton, Input, Textarea, Select, Menu, Popover, Tooltip, Dialog, Switch,
                                     Checkbox, Tabs, Kbd, Badge, ScrollArea, Splitter, ListRow, EmptyState, Spinner
  patterns/                          SettingsRow, Field, Toolbar, Section, ConfirmDialog, PromptDialog
  cx.ts
  (export "./kit/*" in packages/ui/package.json)
apps/desktop/src/shell/              ← layer "app": può importare tutti i pacchetti
  NuovaShell.tsx                     griglia a tre zone, interruttore pannello destro
  sidebar/  ProgettiSidebar.tsx, ConversazioneRow.tsx, ProgettoGroup.tsx          (dati da useChatSidebar)
  conversazione/  Conversazione.tsx, Timeline.tsx, Messaggio.tsx, Markdown.tsx, RigaStrumento.tsx,
                  CardPermesso.tsx, CardDomanda.tsx, CardPiano.tsx, PiedeConversazione.tsx
  composer/  Composer.tsx, MenuModello.tsx, MenuPermessi.tsx, MenuAllega.tsx
  pannello/  PannelloDestro.tsx, ModifichePane.tsx, TerminalePane.tsx, FilePane.tsx   (legge panelTabRegistry + terminale)
  impostazioni/  ImpostazioniShell.tsx                                             (legge settingsSectionRegistry)
  dialoghi/  DialogHosts.tsx
```
Primitivi: base `react-aria-components` (già nel progetto, già usato da 24 file) per tutto ciò che ha focus/overlay (Menu, Popover, Dialog, Select, Tooltip, Tabs); niente Radix/shadcn, per non avere due librerie di accessibilità. `motion` solo dove serve.

### 12.5 Passi (ognuno lascia l'app compilabile e i test verdi)

| # | Passo | Cosa si tocca | Dimensione |
|---|---|---|---|
| 0 | Preparazione | `docs/ui-ux-spec.md` aggiornato con il nuovo design; tema "classico" convertito in JSON; `components.json` rimosso; `it.ts`: valori "sessione→conversazione", "workspace→progetto" | S (1–2 gg) |
| 1 | Token + icone | `kit/tokens.css` importato in `globals.css` accanto a `theme.css`; `kit/icon/*` con le 126 icone; test che ogni nome usato esista | S (1–2 gg) |
| 2 | Primitivi | `kit/primitives/*` + test di rendering per ognuno (jsdom) + banco `tests/browser/kit.html` | M (4–6 gg) |
| 3 | Shell vuota con interruttore | `App.tsx` sceglie `NuovaShell` da `thock.ui`; `NuovaShell` monta sidebar/centro/pannello con segnaposto ma **riusa** `ChatConversation` vecchio al centro: l'app è già usabile in modalità nuova | S (2 gg) |
| 4 | Sidebar progetti→conversazioni | `shell/sidebar/*` su `useChatSidebar`; dialoghi worktree/motore riusati da `ChatPageDialogs` | M (3–5 gg) |
| 5 | Pannello destro | `PannelloDestro` con Modifiche/Terminale/File, chiuso di default; incapsula `ChangesPanel`/`FilesPanel`/`TerminalView` così come sono, poi ne riscrive il JSX esterno (header, righe) | M (4–6 gg) |
| 6 | Conversazione | nuovo JSX su `createTimelineRowsBuilder`, `memoizeMessageHistory`, `useScrollFollow`, `useLiveReveal`, `planLiveMarkdown`, `splitMarkdown`; card permesso/domanda/piano; piede con `RunStatusStrip` riscritto | L (8–12 gg) |
| 7 | Composer | nuovo JSX su `useComposerActions`, `useComposerPickers`, `useComposerImages`, `ComposerInputHandle`; `ComposerEditable` + `file-tags.ts` tenuti finché il nuovo editor non passa gli stessi test | L (6–10 gg) |
| 8 | Impostazioni + dialoghi + palette | `ImpostazioniShell` su `settingsSectionRegistry`; sezioni ridisegnate una per una (le 13 con `ipc` in .tsx: estrarre prima un hook .ts); `DialogHosts` sul nuovo `Dialog` | L (8–12 gg) |
| 9 | Inversione del default | `thock.ui` default `nuova`; una release con la classica ancora disponibile | S |
| 10 | Rimozione | cancellare `ChatPage` & co., `SessionTabStrip`, `split/*` (se confermato), `packages/ui/src/components/**`, `theme.css`, `typography.css`, `thock-mapping.css`; test vecchi di rendering spostati/cancellati insieme al componente; baseline dep-cruiser invariata o più bassa | M (3–5 gg) |

Totale indicativo: 6–9 settimane di lavoro pieno. I passi 4, 5 e 8 sono indipendenti tra loro dopo il 3.

### 12.6 Come tenere i test verdi
- I 143 test `.ts` e i 7 node test non si toccano: la logica non cambia. Se cambiano, è un segnale che si sta toccando logica per sbaglio.
- I 118 test `.tsx` vecchi restano finché il loro componente esiste (passo 10). Ogni componente nuovo nasce con il proprio test in `apps/desktop/src/shell/**` (incluso da `src/**/*.test.tsx`) che riprende **gli stessi casi** del test vecchio corrispondente (es. `composer-image-scope.test.tsx`, `question.test.tsx`, `plan-review.test.tsx`, `grant.test.tsx`, `use-chat-sidebar.test.tsx`): prima si copia il test, si punta al componente nuovo, poi lo si fa passare.
- Test di invarianti di streaming (vedi `docs/invariants.md`): la nuova `Timeline` va provata con `chat-stress` (`tests/browser`) e `pnpm bench:chat` prima e dopo, sullo stesso input.
- `thock-themes.test.ts`: aggiornarlo quando il classico diventa JSON.
- `pnpm check:deps` a ogni passo; nessuna nuova voce nella baseline.

### 12.7 Rischi
1. **Prestazioni dello streaming** (alto): `MessageTimeline` (1 390 righe) incorpora virtualizzazione, riferimenti stabili, pin in coda, ancore; un JSX nuovo può rompere "nessun ricalcolo dei messaggi finiti". Mitigazione: tenere tutti i `.ts` della catena e misurare con i banchi esistenti.
2. **Dialoghi di sicurezza** (alto): grant, consenso credenziali, conferma probe MCP, chiusura. Devono restare montati in entrambe le shell, con la stessa semantica; niente effetti al montaggio.
3. **Hook accoppiati al vecchio layout** (medio): `setDialog`/`ChatPageDialog`, `composerInputRef` passato a `useChatSidebar`, `useComposerBridge` legato allo split. Servono adattatori sottili, non modifiche agli hook.
4. **Schede e split** (medio): lo store persiste `openTabs` in localStorage; nascondere la striscia non basta, va verificato che `active` resti coerente quando si chiude/apre una conversazione dalla sidebar.
5. **Due design system insieme** (medio): `theme.css` e `kit/tokens.css` nello stesso foglio. Usare nomi di utility diversi (`bg-surface` vs `bg-background-primary-default`) per non collidere; `cx.ts` nuovo con il proprio elenco per `tailwind-merge`.
6. **Regex del dep-cruiser** (basso): non creare in `apps/desktop/src/` cartelle `components/base`, `hooks`, `utils`, `lib`, `features/<nome>`; usare `shell/`.
7. **Componenti `.tsx` che chiamano `ipc`** (medio): 31 file; ridisegnarli senza prima estrarre la chiamata in un hook rischia di perdere gestione degli errori/annullamento.
8. **Terminologia** (basso): rinominare solo i valori italiani; nessuna rinomina di tipi/chiavi (`Workspace`, `SessionMeta`, `sessionKey`) per non toccare IPC.
9. **Banchi `tests/browser`** (basso): ~30 banchi legati ai componenti vecchi; ritirarli con il componente, tenere `chat-stress`/`chat-replay` portandoli sulla nuova timeline.

### 12.8 Domande aperte per il proprietario
- Schede multiple e split: si eliminano del tutto (passo 10) o restano come funzione nascosta?
- Il terminale nel pannello destro è uno solo per progetto o più terminali con schede interne?
- Il diff si apre al centro (oggi) o dentro il pannello Modifiche?
- Impostazioni: overlay modale (oggi) o vista a tutta finestra al posto della conversazione?
