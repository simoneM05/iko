/**
 * Release notes shown in the release-notes center tab (ReleaseNotesPane).
 * Newest first; add an entry at release time. Content is in Italian and
 * English; the tab shows the one matching the UI language (English fallback).
 */

/** Repo the release-notes tab links to for the Star banner / about page. */
export const GITHUB_REPO_URL = "https://github.com/simoneM05/thock";

export interface ChangelogEntry {
  version: string;
  date: string;
  content: {
    it: string;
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
