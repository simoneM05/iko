/**
 * Release notes shown in the release-notes center tab (ReleaseNotesPane).
 * Newest first; add an entry at release time. New entries are written in
 * English only; older ones also carry an Italian text, which the tab shows
 * when the UI is in Italian.
 */

/** Repo the release-notes tab links to for the Star banner / about page. */
export const GITHUB_REPO_URL = "https://github.com/simoneM05/thock";

export interface ChangelogEntry {
  version: string;
  date: string;
  content: {
    /** Only older entries have one; new entries are English only. */
    it?: string;
    en: string;
  };
}

/** Version comparison: strips an optional leading v on both sides, case-insensitive. */
export function sameVersion(a: string, b: string): boolean {
  return a.trim().replace(/^v/i, "").toLowerCase() === b.trim().replace(/^v/i, "").toLowerCase();
}

/** The local entry for exactly `version`; no fallback to a neighbouring
 *  version, or v1.0.7's notes would show under the v1.0.8 heading. */
export function changelogEntryFor(version: string): ChangelogEntry | undefined {
  return CHANGELOG_DATA.find((entry) => sameVersion(entry.version, version));
}

export const CHANGELOG_DATA: ChangelogEntry[] = [
  {
    version: "0.2.0-rc.9",
    date: "2026-12-24",
    content: {
      en: `✅ **Iko: a new name and logo, the version always in sight, and a livelier update and startup**

**New name: Iko**
- Thock is now Iko: the window, the texts in English and Italian, and the messages other AI apps read over MCP all say Iko. A new minimal logo: "iko" in round white strokes on a dark tile, the dot of the i in orange.
- The app menu entry and the installer files still say Thock for now, so this update replaces the installed app instead of adding a second one.

**Version always in sight**
- The foot of the sidebar shows the version you are running, beside Settings. Click it to open About; an orange dot appears when a newer version is available.

**About**
- A new card: the logo, the name, the version (click to copy it), the update channel, the result of the last check, the release notes and GitHub.

**Updating**
- After "Update and restart", a screen shows the update at work: a progress bar with the real download in percent and megabytes, then the install. "Continue in background" (or Esc) hides it.

**Startup**
- The logo draws itself while the app starts, with the version under it, and fades away into the app instead of disappearing at once.`,
    },
  },
  {
    version: "0.2.0-rc.8",
    date: "2026-12-22",
    content: {
      en: `✅ **A new window layout: no top bar, limits under the composer, one icon set**

**Window**
- No more top bar: the sidebar runs from the top of the window, with small window buttons in its head, and the work sits in a card beside it.
- The row of tabs is the only header of a pane, and it holds the pane's commands; right-click a pane for its menu.
- The index of the turns moved into the tab row.
- Window transparency is now off by default (you can still turn it on in Settings).

**Sidebar**
- Every conversation shows the logo of the AI it runs on.
- Plan limits are no longer in the sidebar.

**Limits and cost**
- Limits are shown only under the composer; the limits icon in the top bar is gone.
- Under the composer, context, limits and cost are now separate, and the cost is hidden when you use a subscription.

**Icons and themes**
- Icons are now one set (Lucide); the choice of icon set in Settings is gone.
- Themes now set every colour of the interface.`,
    },
  },
  {
    version: "0.2.0-rc.7",
    date: "2026-12-22",
    content: {
      en: `✅ **Search inside every conversation from Ctrl K, and a cleaner model picker**

**Search (Ctrl K)**
- The search at the top now also finds the text of your messages, in every conversation, and shows the matching excerpt.
- The conversation you are in comes first, then the others of the same project, then the rest.
- Picking a result opens the conversation right on that message, even an old one, with the find bar ready to step through the other matches.
- Excerpts are longer, also in the session search.

**Model picker**
- Rows show only the model name, without the description.`,
    },
  },
  {
    version: "0.2.0-rc.6",
    date: "2026-12-22",
    content: {
      en: `✅ **Tasks and reminders, every Claude Code permission mode, and full model lists**

**Claude Code permissions**
- Auto is now Claude's own auto mode: commands run without asking, and Claude's safety check blocks the risky ones. Before, Thock's Auto only approved file edits and asked for every command. It needs a recent Claude Code: update it if messages stop with an error about the permission mode.
- All six modes are in the composer menu. The new ones are "Accept edits", which edits files by itself and asks for commands, and "Don't ask", which denies what you have not already allowed. Both appear only with Claude Code.

**Model picker**
- Claude now lists every model it offers, older versions included (Opus 5.5, Opus 4.8, Sonnet 4.6 and so on), not only the four families. Each row says which version it runs.
- Grok also lists its built-in models, not only the ones in its config file.
- Both lists are read when you open the picker, and remembered for the next launch.

**Tasks and reminders**
- New Tasks page in the sidebar. Write what there is to do, then pick one of the next seven days with a click, or another day. The time is optional.
- A reminder sends a notification when it is due, while Thock is open.
- Rows are grouped by day, with overdue ones first. Tick the circle to complete one.

**Omarchy bar (Linux, optional)**
- A plugin adds a button to the Omarchy bar that creates tasks and lists the open ones, with reminders even when Thock is closed. It is installed by hand from \`integrations/omarchy/thock-tasks\` in the repository.`,
    },
  },
  {
    version: "0.2.0-rc.5",
    date: "2026-12-18",
    content: {
      en: `🗂️ **Tabs in every pane, limits at a glance, and updates from inside the app**

**Updates**
- Thock can now update itself: Settings › About › "Check for updates", then "Update and restart". At startup it checks once and only shows a notice. Nothing is downloaded until you click.
- Choose "Stable only" or "Pre-releases too" in the same place. Every update is signed and checked before it is installed. The \`.deb\` asks for your admin password, and the AppImage and Windows installer update in place.
- This version still has to be installed by hand. From the next one on, the button does it.

**Panes and tabs**
- Each pane has its own row of tabs, for conversations and files. New tabs open in the active pane, and the title, side panel and terminal follow it.
- A plain click replaces the shown tab, unless it is pinned or has unsaved changes. Ctrl+click opens a new tab, and Ctrl+Alt+click opens it beside.
- Drag tabs and sidebar rows to an edge to split, or to the centre to move them.
- Shortcuts:
  - Ctrl+Tab switches to a recent tab;
  - Ctrl+PageUp/Down moves to the previous or next tab;
  - Ctrl+\\ splits the pane;
  - Ctrl+Alt+arrows move between panes;
  - Alt or Ctrl+1…9 jumps to a tab.
- The layout comes back after a restart.

**Limits and costs**
- A single icon in the top bar shows the highest plan limit across all engines. Hover over it to list every engine's limits.
- Under the composer, the cost of the conversation:
  - money actually spent (API keys);
  - the equivalent cost on a subscription;
  - tokens for local engines.
- An optional monthly budget turns the cost yellow at 80% and red at 100%. It never blocks sending.

**Artifacts**
- The code shows while Claude is still writing the file.
- Pages built by a command, such as \`node build.mjs\`, now open in place of their template.

**Faster start**
- The window no longer waits for your login shell. The PATH it reports is passed to every program Thock starts.`,
    },
  },
  {
    version: "0.2.0-rc.4",
    date: "2026-12-17",
    content: {
      en: `✨ **Sharper text, a translucent window and bigger trackers**

**Window and text**
- Text on Linux is sharper: no more dark, coloured edges around letters.
- Window transparency (Linux): turn it on or off and choose how see-through the frame is, in Settings › General › Appearance. Without a compositor the window stays opaque on its own.
- The window buttons follow your desktop's layout: which ones, which side and in what order.

**Tracker**
- Repositories with more than 300 open issues: "Load more" reads the next ones, and "Search on GitHub" finds an issue that is not loaded yet.
- "Show GitHub avatars" (Settings › General › Behavior): on by default. Turn it off and Thock no longer contacts GitHub for project and people pictures.

**Release notes** are now in English.`,
    },
  },
  {
    version: "0.2.0-rc.3",
    date: "2026-12-17",
    content: {
      en: `📦 **First version to install on Linux and Windows**

**Install**
- Linux: AppImage (any distribution, Fedora included) and .deb package (Ubuntu, Debian).
- Windows: .exe installer. It is not signed yet, so Windows may show a warning before starting it.

**Fixes**
- Claude Code plan limits: the 5-hour and 7-day bars show the real usage. Before, the percentage was missing and the 7-day bar did not appear.
- DeepSeek Harness starts again after Thock was closed abruptly (a crash or a forced quit). Thock ends the \`dsh\` server left running from the previous time, only when it started it itself. The same goes for the OpenCode server.`,
    },
  },
  {
    version: "0.2.0-rc.2",
    date: "2026-12-16",
    content: {
      it: `🗂️ **Tracker rifatto, artifact e cronologia Git**

**Tracker**
- Elenco a righe compatte, Bacheca e Mappa: la Mappa dice da dove partire e cosa si sblocca dopo.
- Un solo menu Filtri per stato, tipo, area e persona, con i filtri attivi sempre visibili e rimovibili.
- Le issue si aprono dentro Thock e si modificano dove le leggi: titolo, descrizione, stato, tipo, etichette, persone, issue madre e dipendenze, più i commenti. Caselle da spuntare con un clic, testo già formattato mentre scrivi e «Chiudi issue».
- Repository privati e di organizzazioni con il login della GitHub CLI, solo se lo permetti. Thock non salva mai il token. Sostituisce «Collega GitHub».
- «Nuova issue»: creala da Thock con etichette, persone, issue madre e dipendenze.
- Nella Mappa trascina una issue su un'altra per collegarle: la card segue il puntatore, poi scegli il tipo di collegamento.
- Tasto destro su ogni issue: aprila, lavoraci, copia il link, chiudila o riaprila.
- «Lavora su questa»: scegli se partire da un piano o farla subito e se includere i commenti. Il messaggio è pronto nel campo di scrittura, lo invii tu.
- Vista, raggruppamento e filtri ricordati per ogni progetto.

**Artifact**
- Quando Claude crea una pagina HTML, si apre a destra della conversazione e si aggiorna a ogni modifica. La barra laterale si chiude per lasciare spazio.
- Ogni versione resta nel menu del pannello: puoi rivederla e ripristinarla.
- La sezione Artifact mostra tutte le pagine; un clic riapre la conversazione giusta con la pagina accanto.
- Gli script di una pagina partono solo quando premi «Avvia».
- «Pubblica come artifact» manda un file HTML o Markdown su claude.ai, sempre dopo la tua conferma.

**Claude Code**
- Il processo resta pronto tra un messaggio e l'altro: le risposte successive partono prima.
- I connettori di claude.ai si accendono e spengono dalle impostazioni.
- Chiudendo una sessione si chiudono anche i comandi lasciati in esecuzione.

**Interfaccia**
- Nuova barra in alto: titolo, ricerca al centro e pulsanti per Modifiche, Terminale e File.
- Modifiche e File si aprono a destra, il terminale sotto la conversazione. Trascina i bordi per cambiare le misure.
- Modifiche: un solo elenco con le caselle per scegliere i file, e clic su un file per vedere cosa cambia senza uscire dall'elenco. «Commit e push» in un passo solo.
- Cronologia dei commit, con il grafico dei rami: messaggio completo, autore, date, etichette, file e differenze di ognuno. Da un commit puoi aprire un nuovo ramo.
- Stash: metti da parte tutte le modifiche o solo alcune, e le riprendi quando vuoi.
- Una barra con ramo, controllo del remoto, pull e push è sempre in vista nel pannello.
- La barra laterale chiusa tiene le stesse icone nello stesso punto, e la conversazione si adatta allo spazio che resta.
- L'indice della conversazione mostra la domanda corrente, non solo il numero.
- «Nuova conversazione» porta sempre il cursore nel campo di scrittura, e nella ricerca le conversazioni avviate in una sottocartella dicono quale.
- Pulsanti uniformi in tutte le schermate.
- Ogni progetto può avere la sua icona: menu contestuale › Cambia icona….
- Linux: barra del titolo integrata nella finestra e testo più nitido.
- Icona dell'app leggibile anche nelle misure piccole.`,
      en: `🗂️ **New Tracker, artifacts and Git history**

**Tracker**
- Compact List, Board and Map: the Map shows where to start and what opens next.
- One Filters menu for status, type, area and person, with active filters always visible and removable.
- Issues open inside Thock and are edited where you read them: title, description, status, type, labels, people, parent issue and dependencies, plus comments. Tick boxes with one click, text formatted while you write, and "Close issue".
- Private and organization repositories through the GitHub CLI's login, only if you allow it. Thock never saves the token. Replaces "Connect GitHub".
- "New issue": create one from Thock with labels, people, parent issue and dependencies.
- In the Map, drag an issue onto another to link them: the card follows the pointer, then you choose the kind of link.
- Right click on any issue: open it, work on it, copy its link, close or reopen it.
- "Work on this": choose whether to start from a plan or do it right away, and whether to include the comments. The message is ready in the composer, you send it.
- View, grouping and filters remembered for each project.

**Artifacts**
- When Claude creates an HTML page, it opens at the right of the conversation and updates at each edit. The sidebar folds to make room.
- Every version stays in the panel's menu: you can look at it again and restore it.
- The Artifacts section shows every page; a click reopens the right conversation with the page beside it.
- A page's scripts start only when you press "Run".
- "Publish as Artifact" sends an HTML or Markdown file to claude.ai, always after you confirm.

**Claude Code**
- The process stays ready between messages, so the next replies start sooner.
- claude.ai connectors can be turned on and off in the settings.
- Closing a session also ends the commands it left running.

**Interface**
- New top bar: title, search in the middle and buttons for Changes, Terminal and Files.
- Changes and Files open on the right, the terminal under the conversation. Drag the edges to resize them.
- Changes: one list with checkboxes to choose the files, and a click on a file shows what changed without leaving the list. "Commit and push" in one step.
- Commit history, with the branch graph: full message, author, dates, tags, files and diffs of each. You can start a new branch from a commit.
- Stash: put all your changes aside, or only some, and take them back when you want.
- A bar with the branch, fetch, pull and push is always in view in the panel.
- The closed sidebar keeps the same icons at the same point, and the conversation adapts to the space left.
- The conversation index shows the current question, not only its number.
- "New conversation" always puts the cursor in the composer, and in search, conversations started in a subfolder say which one.
- Consistent buttons on every screen.
- Each project can have its own icon: context menu › Change icon….
- Linux: title bar built into the window, and sharper text.
- App icon readable at small sizes too.`,
    },
  },
  {
    version: "0.2.0-rc.1",
    date: "2026-12-15",
    content: {
      it: `🧪 **Prima release candidate**

**Interfaccia**
- Nuovo aspetto basato su shadcn/ui e ReUI, con colori neutri, in chiaro e in scuro.
- Barra laterale a gruppi: Lavoro (In corso, Tracker, Artifact), conversazioni per progetto o per AI, limiti del piano e Strumenti (Skill, server MCP).
- Barra chiusa: resta una colonna di icone. Nuova Home con conversazioni recenti, spesa di oggi, limiti e progetti.
- Animazioni brevi su barra laterale, pannelli, schede e viste; si spengono con "riduci movimento".
- Finestra stretta e modalità compatta; tutto si usa da tastiera, con scorciatoie personalizzabili.

**Funzioni**
- Limiti del piano di Claude Code e Codex (5 ore e settimana) vicino al campo di scrittura e nella barra laterale.
- Ogni turno viene registrato: Impostazioni › Uso e costi mostra la spesa per giorno, AI, modello e conversazione, con stima ("~") quando l'AI non dà il costo.
- Tracker con le issue GitHub aperte del progetto (API pubblica, nessuna credenziale).
- In corso: conversazioni al lavoro o in attesa e progetti con modifiche non salvate.
- Impostazioni › Testo: carattere dell'interfaccia e del codice, scelto fra quelli inclusi o installati sul computer, e dimensione del testo.
- Set di icone a scelta: Lucide, Phosphor o Tabler.`,
      en: `🧪 **First release candidate**

**Interface**
- New look built on shadcn/ui and ReUI, with neutral colours in light and dark.
- Grouped sidebar: Work (In progress, Tracker, Artifacts), conversations by project or by AI, plan limits, and Tools (Skills, MCP servers).
- A closed sidebar leaves an icon rail. New Home with recent conversations, today's spend, limits and projects.
- Short animations on the sidebar, panes, tabs and views; they turn off with "reduce motion".
- Narrow-window and compact layouts; everything works from the keyboard, with rebindable shortcuts.

**Features**
- Claude Code and Codex plan limits (5-hour and weekly) next to the composer and in the sidebar.
- Every turn is recorded: Settings › Usage and costs shows spending by day, AI, model and conversation, estimated ("~") when the AI reports no cost.
- Tracker with the project's open GitHub issues (public API, no credentials).
- In progress: conversations working or waiting, and projects with uncommitted changes.
- Settings › Text: interface and code font, from the bundled ones or those installed on the computer, and text size.
- Choice of icon set: Lucide, Phosphor or Tabler.`,
    },
  },
  {
    version: "0.1.0",
    date: "2026-12-13",
    content: {
      it: `✨ **Prima versione**
- La prima versione di Thock.`,
      en: `✨ **First release**
- The first release of Thock.`,
    },
  },
];
