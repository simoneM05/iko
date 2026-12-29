import { Children, isValidElement, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { cn } from "@thock/ui/shadcn/utils";
import { CHANGELOG_DATA, changelogEntryFor, sameVersion, type ChangelogEntry } from "@thock/ipc/version/changelog";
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
  h1: ({ children }) => <h1 className="text-title-1-bold text-balance text-fg-1">{children}</h1>,
  h2: ({ children }) => <h2 className="text-headline font-semibold text-balance text-fg-1">{children}</h2>,
  p: ({ children }) => <p className="mt-1.5 text-read text-fg-2">{children}</p>,
  ul: ({ children }) => (
    <ul className="mt-1.5 flex list-disc flex-col gap-1 pl-5 text-read text-fg-2 marker:text-fg-3">{children}</ul>
  ),
  strong: ({ children }) => <strong className="font-semibold text-fg-1">{children}</strong>,
  code: ({ children }) => (
    <code className="rounded-sm bg-control px-1 py-0.5 font-mono text-code text-fg-1">{children}</code>
  ),
  img: ({ src, alt }) =>
    isBundledImage(src) ? (
      <img
        src={src}
        alt={alt ?? ""}
        className="mt-4 mb-4 block h-auto w-full rounded-lg shadow-[0_0_0_1px_var(--k-line)]"
      />
    ) : null,
};

/** The opening of a version: its title and, larger than the rest, its intro. */
const OPENING: Components = {
  ...NOTES,
  p: ({ children }) => <p className="mt-2 text-title-3-regular text-fg-2">{children}</p>,
};

/** One change of a list: the area it is about beside what changed. */
const CHANGES: Components = {
  ...NOTES,
  li: ({ children }) => {
    const [first, ...rest] = Children.toArray(children);
    const area = isValidElement<{ children?: ReactNode }>(first) ? first.props.children : null;
    const named = typeof area === "string" && area.endsWith(":") && rest.length > 0;
    return named ? (
      <li className="grid gap-x-6 gap-y-0.5 py-2.5 @xl:grid-cols-[8.5rem_minmax(0,1fr)]">
        <strong className="font-semibold text-fg-1">{area.slice(0, -1)}</strong>
        {/* The area had a colon, so the sentence starts small. */}
        <div className="min-w-0 first-letter:uppercase">{rest}</div>
      </li>
    ) : (
      <li className="py-2.5">{children}</li>
    );
  },
};

function Notes({ text, components = NOTES }: { text: string; components?: Components }) {
  return (
    // Links are written out as text: following one here would load a website
    // inside the app's own window.
    <ReactMarkdown remarkPlugins={[remarkGfm]} components={components} disallowedElements={["a"]} unwrapDisallowed>
      {text}
    </ReactMarkdown>
  );
}

interface Section {
  /** The heading, and what is under it. */
  title: string;
  body: string;
  /** Changes, for a list ("Improvements", "Fixes"); 0 for a story. */
  changes: number;
}

/** An entry cut at its headings. */
function sectionsOf(text: string): { opening: string; sections: Section[] } {
  const [opening, ...rest] = text.split(/^## /m);
  return {
    opening,
    sections: rest.map((part) => {
      const end = part.indexOf("\n");
      const body = end < 0 ? "" : part.slice(end + 1).trim();
      return {
        title: (end < 0 ? part : part.slice(0, end)).trim(),
        body,
        changes: body.startsWith("- ") ? (body.match(/^- /gm) ?? []).length : 0,
      };
    }),
  };
}

/** The stories side by side as cards, one with a picture across; then the
 *  lists of smaller changes. */
function EntryNotes({ text }: { text: string }) {
  const { opening, sections } = useMemo(() => sectionsOf(withHeadings(text)), [text]);
  // An old entry may open with its list, before any heading.
  const listAt = opening.search(/^- /m);
  const stories = sections.filter((section) => section.changes === 0);
  const lists = sections.filter((section) => section.changes > 0);
  return (
    <>
      <Notes text={listAt < 0 ? opening : opening.slice(0, listAt)} components={OPENING} />
      {listAt >= 0 && <div className={cn(LIST, "mt-6")}><Notes text={opening.slice(listAt)} components={CHANGES} /></div>}
      {stories.length > 0 && (
        <div className="mt-8 grid gap-3 @xl:grid-cols-2">
          {stories.map((story) => (
            <section
              key={story.title}
              className={cn(
                "min-w-0 rounded-xl bg-control/50 p-5 shadow-[0_0_0_1px_var(--k-line)]",
                story.body.includes("![") ? "col-span-full" : "@xl:last:odd:col-span-full",
              )}
            >
              <Notes text={`## ${story.title}\n\n${story.body}`} />
            </section>
          ))}
        </div>
      )}
      {lists.map((list) => (
        <section key={list.title} className="mt-10">
          <div className="flex items-baseline gap-2 border-b border-(--k-line) pb-2">
            <h2 className="text-headline font-semibold text-fg-1">{list.title}</h2>
            <span aria-hidden className="k-tnum text-small text-fg-2">{list.changes}</span>
          </div>
          <div className={LIST}><Notes text={list.body} components={CHANGES} /></div>
        </section>
      ))}
    </>
  );
}

/** Rows with a line between; lists inside a row keep their bullets. */
const LIST = "[&>ul]:mt-0 [&>ul]:list-none [&>ul]:gap-0 [&>ul]:divide-y [&>ul]:divide-(--k-line) [&>ul]:pl-0 [&_ul_ul_li]:py-0";

/** "2026-12-22" in the UI language; UTC, or the day shifts west of Greenwich. */
function formatDate(date: string, language: string): string {
  return new Intl.DateTimeFormat(language, { dateStyle: "long", timeZone: "UTC" }).format(new Date(date));
}

/** "22 Dec", for the list of versions. */
function formatShortDate(date: string, language: string): string {
  return new Intl.DateTimeFormat(language, { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(date));
}

/** Every version with notes, newest first: beside the notes, or above them
 *  in one line when the tab is narrow. */
function Versions({ shown, onPick }: { shown?: string; onPick: (version: string) => void }) {
  const { t, i18n } = useTranslation();
  const list = useRef<HTMLUListElement>(null);
  useEffect(() => {
    list.current?.querySelector('[aria-current="true"]')?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [shown]);
  return (
    <nav
      aria-label={t("changelog.versions")}
      className="flex shrink-0 flex-col border-b border-(--k-line) @3xl:w-48 @3xl:border-r @3xl:border-b-0"
    >
      <p aria-hidden className="hidden px-5 pt-6 pb-2 text-small text-fg-2 @3xl:block">{t("changelog.versions")}</p>
      <ul ref={list} className="k-thin-scroll flex min-h-0 gap-0.5 overflow-auto px-3 py-2 @3xl:flex-col @3xl:pt-0 @3xl:pb-6">
        {CHANGELOG_DATA.map(({ version, date }) => {
          const current = shown !== undefined && sameVersion(version, shown);
          return (
            <li key={version} className="shrink-0">
              <button
                type="button"
                aria-current={current || undefined}
                onClick={() => onPick(version)}
                className={cn(
                  "flex h-8 w-full cursor-pointer items-center justify-between gap-3 rounded-lg px-2.5 text-ui whitespace-nowrap outline-none focus-visible:ring-2 focus-visible:ring-ring/60",
                  current ? "bg-accent-soft font-semibold text-accent-text" : "text-fg-1 hover:bg-control",
                )}
              >
                <span className="k-tnum">v{version}</span>
                <time dateTime={date} className={cn("k-tnum hidden text-small font-normal @3xl:block", !current && "text-fg-2")}>
                  {formatShortDate(date, i18n.language)}
                </time>
              </button>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/**
 * Release-notes tab (center area, one instance): the notes of one version from
 * the local `CHANGELOG_DATA`, with the list of all of them beside. The first
 * launch after an upgrade (`upgrade-announcement.ts`) announces that version
 * through `unreadVersion`, marked "New version" until the tab is closed;
 * opened by hand, it shows the latest entry. A version without an entry says
 * so, never another version's notes.
 */
export function ReleaseNotesPane() {
  const { t, i18n } = useTranslation();
  const unreadVersion = useReleaseNotesTabStore((s) => s.unreadVersion);
  const [picked, setPicked] = useState<string>();
  // A version announced while another is read takes its place.
  const [announced, setAnnounced] = useState(unreadVersion);
  if (announced !== unreadVersion) {
    setAnnounced(unreadVersion);
    if (unreadVersion !== undefined) setPicked(undefined);
  }
  const version = picked ?? unreadVersion ?? CHANGELOG_DATA[0]?.version;
  const entry = version === undefined ? undefined : changelogEntryFor(version);

  return (
    <div className="@container h-full min-h-0 w-full bg-sheet">
      <div className="flex h-full min-h-0 flex-col @3xl:flex-row">
        <Versions shown={version} onPick={setPicked} />
        {/* Another version starts from its top. */}
        <div key={version} className="@container min-h-0 min-w-0 flex-1 overflow-y-auto">
          <article className="mx-auto w-full max-w-[768px] px-6 pt-8 pb-16 @3xl:px-8">
            <div className="mb-2 flex flex-wrap items-center gap-2 text-small text-fg-2">
              {version && <span className="k-tnum font-medium">v{version}</span>}
              {entry && <time dateTime={entry.date}>{formatDate(entry.date, i18n.language)}</time>}
              {unreadVersion !== undefined && version === unreadVersion && (
                <span className="rounded-full bg-accent-soft px-2 py-0.5 font-medium text-accent-text">
                  {t("changelog.newVersion")}
                </span>
              )}
            </div>
            {entry ? (
              <EntryNotes text={entryText(entry, i18n.language)} />
            ) : (
              <>
                <h1 className="text-title-1-bold text-fg-1">{t("changelog.title")}</h1>
                <p className="mt-2 text-read text-fg-2">{t("settings.updateNotesEmpty")}</p>
              </>
            )}
          </article>
        </div>
      </div>
    </div>
  );
}
