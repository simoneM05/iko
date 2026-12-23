import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { CHANGELOG_DATA, changelogEntryFor, type ChangelogEntry } from "@thock/ipc/version/changelog";
import { useReleaseNotesTabStore } from "@thock/workbench/features/update/notes-tab";

/** The entry's text in the UI language; new entries exist in English only. */
function entryText(entry: ChangelogEntry, language: string): string {
  return (language.toLowerCase().startsWith("it") && entry.content.it) || entry.content.en;
}

/**
 * Entries before the format of docs/release-notes.md wrote the title as
 * "✅ **Title**" and the sections as a line in bold: turn both into headings,
 * so every version reads the same.
 */
function withHeadings(text: string): string {
  return text.replace(/^[^\w*\n]*\*\*([^*\n]+)\*\*$/gm, (_, title: string, offset: number) =>
    offset === 0 ? `# ${title}` : `## ${title}`,
  );
}

/** Only pictures shipped with the app. The tab opens by itself after an
 *  upgrade, so a remote one would be a network request at startup. */
const isBundledImage = (src: unknown): src is string =>
  typeof src === "string" && /^\/release-notes\/(?!.*\.\.)[\w./-]+$/.test(src);

const NOTES: Components = {
  h1: ({ children }) => <h1 className="text-hero text-balance text-fg-1">{children}</h1>,
  h2: ({ children }) => <h2 className="mt-8 text-headline text-fg-1">{children}</h2>,
  p: ({ children }) => <p className="mt-2 text-read text-fg-2">{children}</p>,
  ul: ({ children }) => (
    <ul className="mt-2 flex list-disc flex-col gap-1.5 pl-5 text-read text-fg-2 marker:text-fg-3">{children}</ul>
  ),
  strong: ({ children }) => <strong className="font-medium text-fg-1">{children}</strong>,
  code: ({ children }) => (
    <code className="rounded-sm bg-control px-1 py-0.5 font-mono text-code text-fg-1">{children}</code>
  ),
  img: ({ src, alt }) =>
    isBundledImage(src) ? (
      <img
        src={src}
        alt={alt ?? ""}
        className="my-4 block h-auto w-full rounded-lg shadow-[0_0_0_1px_var(--k-line)]"
      />
    ) : null,
};

/** "2026-12-22" in the UI language; UTC, or the day shifts west of Greenwich. */
function formatDate(date: string, language: string): string {
  return new Intl.DateTimeFormat(language, { dateStyle: "long", timeZone: "UTC" }).format(new Date(date));
}

/**
 * Release-notes tab (center area, one instance): the notes of one version from
 * the local `CHANGELOG_DATA`. The first launch after an upgrade
 * (`upgrade-announcement.ts`) announces that version through `unreadVersion`,
 * marked "New version" until the tab is closed; opened by hand, it shows the
 * latest entry. A version without an entry says so, never another version's
 * notes.
 */
export function ReleaseNotesPane() {
  const { t, i18n } = useTranslation();
  const unreadVersion = useReleaseNotesTabStore((s) => s.unreadVersion);
  const entry = useMemo(
    () => (unreadVersion ? changelogEntryFor(unreadVersion) : CHANGELOG_DATA[0]),
    [unreadVersion],
  );
  const version = unreadVersion ?? entry?.version;

  return (
    <div className="h-full min-h-0 w-full overflow-y-auto bg-sheet">
      <article className="mx-auto w-full max-w-[720px] px-6 pt-10 pb-16">
        <div className="mb-3 flex flex-wrap items-center gap-2 text-small text-fg-3">
          {version && <span className="k-tnum font-medium text-fg-2">v{version}</span>}
          {entry && <time dateTime={entry.date}>{formatDate(entry.date, i18n.language)}</time>}
          {unreadVersion !== undefined && (
            <span className="rounded-full bg-accent-soft px-2 py-0.5 font-medium text-accent-text">
              {t("changelog.newVersion")}
            </span>
          )}
        </div>
        {entry ? (
          // Links are written out as text: following one here would load a
          // website inside the app's own window.
          <ReactMarkdown remarkPlugins={[remarkGfm]} components={NOTES} disallowedElements={["a"]} unwrapDisallowed>
            {withHeadings(entryText(entry, i18n.language))}
          </ReactMarkdown>
        ) : (
          <>
            <h1 className="text-hero text-fg-1">{t("changelog.title")}</h1>
            <p className="mt-2 text-read text-fg-2">{t("settings.updateNotesEmpty")}</p>
          </>
        )}
      </article>
    </div>
  );
}
