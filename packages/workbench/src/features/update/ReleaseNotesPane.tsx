import {
  Children, isValidElement, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode,
} from "react";
import { useTranslation } from "react-i18next";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { cn } from "@thock/ui/shadcn/utils";
import { CHANGELOG_DATA, changelogEntryFor, sameVersion, type ChangelogEntry } from "@thock/ipc/version/changelog";
import { useReleaseNotesTabStore } from "@thock/workbench/features/update/notes-tab";
import { firstSentence, plainText, readNotes, type NotesSection, type NotesText } from "./notes-text";
import { useNotesReading } from "./use-notes-reading";

/** The entry's text in the UI language; new entries exist in English only. */
function entryText(entry: ChangelogEntry, language: string): string {
  return (language.toLowerCase().startsWith("it") && entry.content.it) || entry.content.en;
}

/** Only pictures shipped with the app. The tab opens by itself after an
 *  upgrade, so a remote one would be a network request at startup. */
const isBundledImage = (src: unknown): src is string =>
  typeof src === "string" && /^\/release-notes\/(?!.*\.\.)[\w./-]+$/.test(src);

const NOTES: Components = {
  h1: ({ children }) => <h1 className="text-title-1-bold text-balance text-fg-1">{children}</h1>,
  h2: ({ children }) => <h2 className="text-title-2-semibold text-balance text-fg-1">{children}</h2>,
  p: ({ children }) => <p className="mt-2.5 text-read text-fg-2">{children}</p>,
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
        className="mt-5 mb-5 block h-auto w-full rounded-xl shadow-[0_0_0_1px_var(--k-line)]"
      />
    ) : null,
};

/** The opening of a version, larger than the rest. */
const OPENING: Components = {
  ...NOTES,
  p: ({ children }) => <p className="mt-3 text-title-3-regular text-pretty text-fg-2 first:mt-0">{children}</p>,
};

/** The title alone: its marks, without a paragraph around. */
const TITLE: Components = { ...NOTES, p: ({ children }) => <>{children}</> };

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

/** Comes in with the version, one step after the other. */
const enterAt = (step: number) => ({ "--k-enter-delay": `${step * 60}ms` }) as CSSProperties;

/**
 * What to read first: a line for each story, which goes to it. Only with more
 * than one story: a single one is right below.
 */
function Highlights({ stories, onPick }: { stories: NotesSection[]; onPick: (index: number) => void }) {
  const { t } = useTranslation();
  if (stories.length < 2) return null;
  return (
    <nav
      aria-label={t("changelog.highlights")}
      className="k-enter mt-8 rounded-xl bg-control/50 p-2 shadow-[0_0_0_1px_var(--k-line)]"
      style={enterAt(2)}
    >
      <p aria-hidden className="px-3 pt-2 pb-1 text-small font-medium text-fg-2">{t("changelog.highlights")}</p>
      <ul>
        {stories.map((story, index) => (
          <li key={story.title} className="k-enter" style={enterAt(3 + index)}>
            <button
              type="button"
              onClick={() => onPick(index)}
              className="group flex w-full cursor-pointer items-baseline gap-3 rounded-lg px-3 py-2 text-left text-read text-fg-2 outline-none hover:bg-control focus-visible:ring-2 focus-visible:ring-ring/60"
            >
              <span className="min-w-0 flex-1">
                <strong className="font-semibold text-accent-text">{plainText(story.title)}</strong>
                {story.body && <span className="block">{firstSentence(story.body)}</span>}
              </span>
              <span
                aria-hidden
                className="text-fg-3 transition-transform duration-(--k-dur-base) ease-(--k-ease) group-hover:translate-y-0.5 group-hover:text-accent-text"
              >
                ↓
              </span>
            </button>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/** One part of the notes, as wide as the page, a line above it. */
function Part({ title, first, children }: { title: string; first: boolean; children: ReactNode }) {
  return (
    <section
      data-notes-section
      tabIndex={-1}
      aria-label={plainText(title)}
      className={cn("k-reveal scroll-mt-2 pt-10 outline-none", first ? "mt-2" : "mt-10 border-t border-(--k-line)")}
    >
      {children}
    </section>
  );
}

/** The stories, one below the other, then the lists of smaller changes. */
function EntryNotes({ notes, onPick }: { notes: NotesText; onPick: (index: number) => void }) {
  return (
    <>
      <div className="k-enter mt-5" style={enterAt(1)}>
        <Notes text={notes.opening} components={OPENING} />
      </div>
      {notes.openingList && (
        <div className={cn(LIST, "k-enter mt-6")} style={enterAt(2)}>
          <Notes text={notes.openingList} components={CHANGES} />
        </div>
      )}
      <Highlights stories={notes.stories} onPick={onPick} />
      {notes.stories.map((story, index) => (
        <Part key={story.title} title={story.title} first={index === 0}>
          <Notes text={`## ${story.title}\n\n${story.body}`} />
        </Part>
      ))}
      {notes.lists.map((list, index) => (
        <Part key={list.title} title={list.title} first={index === 0 && notes.stories.length === 0}>
          <div className="flex items-baseline gap-2">
            <h2 className="text-title-2-semibold text-fg-1">{list.title}</h2>
            <span aria-hidden className="k-tnum text-small text-fg-2">{list.changes}</span>
          </div>
          <div className={cn(LIST, "mt-2")}><Notes text={list.body} components={CHANGES} /></div>
        </Part>
      ))}
    </>
  );
}

/** "In this update": the parts of the page, with a mark that moves to the one
 *  being read. Beside the notes, only where there is room for it. */
function Contents({ parts, reading, onPick }: { parts: NotesSection[]; reading: number; onPick: (index: number) => void }) {
  const { t } = useTranslation();
  const list = useRef<HTMLUListElement>(null);
  const mark = useRef<HTMLDivElement>(null);
  // Titles can take two lines, and the text size can change: measured.
  useLayoutEffect(() => {
    const items = list.current;
    if (!items) return;
    const place = () => {
      const item = items.children[reading] as HTMLElement | undefined;
      if (!item || !mark.current) return;
      mark.current.style.height = `${item.offsetHeight}px`;
      mark.current.style.transform = `translateY(${item.offsetTop}px)`;
    };
    place();
    const sizes = new ResizeObserver(place);
    sizes.observe(items);
    return () => sizes.disconnect();
  }, [reading, parts]);
  return (
    <nav aria-label={t("changelog.contents")} className="sticky top-0 hidden w-56 shrink-0 self-start pt-10 pr-6 pb-6 @4xl:block">
      <p aria-hidden className="pb-2 pl-3 text-small font-medium text-fg-1">{t("changelog.contents")}</p>
      <div className="relative border-l border-(--k-line)">
        <div
          ref={mark}
          aria-hidden
          className="absolute top-0 -left-px w-0.5 rounded-full bg-accent-text transition-[transform,height] duration-(--k-dur-slow) ease-(--k-ease)"
        />
        <ul ref={list}>
          {parts.map((part, index) => (
            <li key={part.title} className="k-enter" style={enterAt(2 + index)}>
              <button
                type="button"
                aria-current={index === reading ? "location" : undefined}
                onClick={() => onPick(index)}
                className={cn(
                  "w-full cursor-pointer rounded-r-md py-1 pr-2 pl-3 text-left text-small outline-none transition-colors duration-(--k-dur-base) hover:text-fg-1 focus-visible:ring-2 focus-visible:ring-ring/60",
                  index === reading ? "font-medium text-accent-text" : "text-fg-2",
                )}
              >
                {plainText(part.title)}
              </button>
            </li>
          ))}
        </ul>
      </div>
    </nav>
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

/** One version: its notes in the middle, what is in them on the right, and how
 *  far the reading is along the top. */
function Version({ version, entry, isNew }: { version?: string; entry?: ChangelogEntry; isNew: boolean }) {
  const { t, i18n } = useTranslation();
  const text = entry && entryText(entry, i18n.language);
  const { scroller, bar, reading, goTo } = useNotesReading(text);
  const notes = useMemo(() => (text === undefined ? undefined : readNotes(text)), [text]);
  const parts = useMemo(() => (notes ? [...notes.stories, ...notes.lists] : []), [notes]);
  return (
    <div className="relative flex min-h-0 min-w-0 flex-1">
      <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 z-10 h-0.5">
        <div ref={bar} data-notes-progress className="h-full origin-left bg-accent-text" style={{ transform: "scaleX(0)" }} />
      </div>
      <div ref={scroller} data-notes-view className="@container min-h-0 min-w-0 flex-1 overflow-y-auto">
        <div className="flex">
          <div className="@container min-w-0 flex-1">
            <article className="mx-auto w-full max-w-[768px] px-6 pt-10 pb-24 @xl:px-8">
              <header className="k-enter">
                <div className="flex flex-wrap items-center gap-2 text-ui text-fg-2">
                  {version && <span className="k-tnum font-semibold text-accent-text">Kitsubi v{version}</span>}
                  {isNew && (
                    <span className="rounded-full bg-accent-soft px-2 py-0.5 text-small font-medium text-accent-text">
                      {t("changelog.newVersion")}
                    </span>
                  )}
                </div>
                <h1 className="mt-2 text-[2rem]/[2.5rem] font-bold tracking-tight text-balance text-fg-1">
                  {notes ? <Notes text={notes.title} components={TITLE} /> : t("changelog.title")}
                </h1>
                {entry && (
                  <p className="mt-3 text-small text-fg-2">
                    {t("changelog.released")}{" "}
                    <time dateTime={entry.date}>{formatDate(entry.date, i18n.language)}</time>
                    {" · "}
                    {t(entry.version.includes("-") ? "changelog.prerelease" : "changelog.stable")}
                  </p>
                )}
              </header>
              {notes ? (
                <EntryNotes notes={notes} onPick={goTo} />
              ) : (
                <p className="mt-5 text-read text-fg-2">{t("settings.updateNotesEmpty")}</p>
              )}
            </article>
          </div>
          {parts.length > 1 && <Contents parts={parts} reading={reading} onPick={goTo} />}
        </div>
      </div>
    </div>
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
        <Version
          key={version}
          version={version}
          entry={entry}
          isNew={unreadVersion !== undefined && version === unreadVersion}
        />
      </div>
    </div>
  );
}
