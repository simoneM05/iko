/**
 * Release notes shown in the release-notes center tab (ReleaseNotesPane).
 * Newest first; add an entry at release time. Content is bilingual —
 * the tab shows both when available, ordered by the active UI language.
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

/** Version comparison: strip an optional leading v on both sides, case-insensitive. */
export function sameVersion(a: string, b: string): boolean {
  return a.trim().replace(/^v/i, "").toLowerCase() === b.trim().replace(/^v/i, "").toLowerCase();
}

/** The local changelog entry named `version`; if there is none, there is none —
 *  no fallback to a neighbouring version, or v1.0.7's notes would show under a
 *  v1.0.8 heading. */
export function changelogEntryFor(version: string): ChangelogEntry | undefined {
  return CHANGELOG_DATA.find((entry) => sameVersion(entry.version, version));
}

export const CHANGELOG_DATA: ChangelogEntry[] = [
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
