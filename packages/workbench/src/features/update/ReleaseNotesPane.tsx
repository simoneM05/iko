import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { cx } from "@thock/ui/utils/cx";
import { CHANGELOG_DATA, changelogEntryFor, type ChangelogEntry } from "@thock/ipc/version/changelog";
import { useReleaseNotesTabStore } from "@thock/workbench/features/update/notes-tab";

/**
 * Resolve content to display. Shows both IT and EN when both exist,
 * ordered by the active UI language (it / it-* get Italian first).
 */
function resolveChangelogContent(
  entry: ChangelogEntry,
  language?: string,
): { lang: "it" | "en"; text: string }[] {
  const parts = [
    { lang: "it" as const, text: entry.content.it },
    { lang: "en" as const, text: entry.content.en },
  ].filter((part) => part.text);
  return (language ?? "").toLowerCase().startsWith("it") ? parts : parts.reverse();
}

/** One release-notes markdown body (a local bilingual entry) in the app's
 *  prose mapping. */
function ChangelogMarkdown({ text }: { text: string }) {
  return (
    <ReactMarkdown
      remarkPlugins={[remarkGfm]}
      components={{
        h1: ({ children }) => (
          <h4 className="pt-1 pb-1 text-body-medium text-text-primary">{children}</h4>
        ),
        p: ({ children }) => <p className="py-0.5 text-body-regular text-text-primary">{children}</p>,
        ul: ({ children }) => (
          <ul className="flex list-disc flex-col gap-1 py-1 pl-5 text-body-regular text-text-primary marker:text-text-tertiary">
            {children}
          </ul>
        ),
        li: ({ children }) => <li className="pl-0.5">{children}</li>,
        strong: ({ children }) => (
          <strong className="font-semibold text-text-primary">{children}</strong>
        ),
        code: ({ children }) => (
          <code className="rounded-sm bg-background-tertiary-default px-1 py-0.5 font-mono text-[0.85em] text-text-primary">
            {children}
          </code>
        ),
      }}
    >
      {text}
    </ReactMarkdown>
  );
}

/** The local changelog entry named `version`; with no version (tab opened
 *  manually) take the newest one, i.e. the notes of the latest release. With a
 *  version but no matching entry there is no fallback to another version —
 *  v1.0.7's notes must not show under a v1.0.8 heading. */
function localEntryFor(version?: string): ChangelogEntry | undefined {
  return version ? changelogEntryFor(version) : CHANGELOG_DATA[0];
}

/**
 * Release-notes tab (center surface, single instance): the release notes from
 * the local `CHANGELOG_DATA` (bilingual, ordered by the current language); with
 * no entry it shows "This release ships no release notes".
 *
 * The first launch after an upgrade (`upgrade-announcement.ts`) announces the
 * locally recorded notes once and, while unread, puts a dot on the tab and a
 * "New version" badge in the header; the version comes from the tab store's
 * `unreadVersion`.
 */
/** Pane header: title and announced version/date. */
function ReleaseHeader({
  displayVersion,
  displayDate,
  unread,
}: {
  displayVersion: string | undefined;
  displayDate: string | undefined;
  /** Unread flag after the first post-upgrade launch: shows "New version" next to the version. */
  unread: boolean;
}) {
  const { t } = useTranslation();
  return (
    <div className="flex h-12 shrink-0 items-center justify-between gap-3 border-b border-separator-border px-4">
      <div className="flex min-w-0 items-center gap-3">
        <h1 className="shrink-0 text-title-3-medium text-text-primary">{t("changelog.title")}</h1>
        {displayVersion && (
          <span className="shrink-0 rounded-full bg-background-tertiary-default px-2 py-0.5 text-caption-1-medium text-text-secondary">
            v{displayVersion}
          </span>
        )}
        {unread && (
          <span className="shrink-0 rounded-full bg-pill-tab-blue-selected-background px-2 py-0.5 text-caption-1-medium text-accent-500">
            {t("changelog.newVersion")}
          </span>
        )}
        {displayDate && (
          <span className="shrink-0 text-caption-1-regular text-text-tertiary">{displayDate}</span>
        )}
      </div>
    </div>
  );
}

/** Release-notes body: bilingual local entry, or the empty copy. */
function ReleaseBody({ parts }: { parts: { lang: "it" | "en"; text: string }[] }) {
  const { t } = useTranslation();
  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
      <div className="mx-auto flex w-full max-w-[52rem] flex-col gap-4">
        {parts.length > 0 ? (
          parts.map((part, idx) => (
            <div
              key={part.lang}
              className={cx(idx > 0 && "border-t border-separator-border pt-3")}
            >
              <ChangelogMarkdown text={part.text} />
            </div>
          ))
        ) : (
          <p className="text-body-regular text-text-secondary">
            {t("settings.updateNotesEmpty")}
          </p>
        )}
      </div>
    </div>
  );
}

export function ReleaseNotesPane() {
  const { i18n } = useTranslation();
  const unreadVersion = useReleaseNotesTabStore((s) => s.unreadVersion);
  // Version in the tab header: the unread version announced after an upgrade, else the newest local entry.
  const local = useMemo(() => localEntryFor(unreadVersion), [unreadVersion]);
  const displayVersion = unreadVersion ?? local?.version;
  const displayDate = local?.date;
  const parts = local ? resolveChangelogContent(local, i18n.language) : [];

  return (
    <div className="flex h-full min-h-0 w-full flex-col overflow-hidden bg-background-primary-default">
      <ReleaseHeader
        displayVersion={displayVersion}
        displayDate={displayDate}
        unread={unreadVersion !== undefined}
      />
      <ReleaseBody parts={parts} />
    </div>
  );
}
