import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { ipc, type Artifact, type Message } from "@thock/ipc";
import { openLink } from "@thock/workbench/features/site/open-link";
import { relativeTime } from "@thock/i18n/relative-time";
import { useArtifactPublish } from "@thock/files/features/files/artifact-publish";
import { useFilesStore } from "@thock/files/features/files/store";
import { ContextMenu, type ContextMenuItems } from "@thock/ui/components/context-menu";
import { Icon, IconButton, kx } from "@thock/ui/kit/primitives";
import { versionName } from "./PageBlock";
import type { PageVersion, Pages } from "./page-places";
import { PageThumb } from "./PageThumb";
import { useArtifacts } from "./store";
import { usePages } from "./use-pages";

/** While the time line is dragged the page follows after this pause: every
 *  stop writes the file. */
const SETTLE_MS = 160;
const VERSIONS_WIDTH = 380;

/** The page that fills a conversation, or null. */
export function useBigPage(key: string): Artifact | null {
  return useArtifacts((s) => {
    const path = s.openByKey[key];
    return path === undefined ? null : s.items[path] ?? null;
  });
}

/** Above the composer while a page fills the conversation: back to the chat,
 *  the page through its versions, and what else it can do. */
export function PageBar({ sessionKey, page, messages, workspace, working }: {
  sessionKey: string;
  page: Artifact;
  messages: readonly Message[];
  workspace: string;
  working: boolean;
}) {
  const { t } = useTranslation();
  const versions = usePages(sessionKey, messages, workspace).versions[page.path] ?? [];
  const [menu, setMenu] = useState<{ kind: "versions" | "more"; x: number; y: number } | null>(null);
  const [dragged, setDragged] = useState<number | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const { close, restore, refresh } = useArtifacts.getState();
  const last = versions.at(-1)?.n ?? 1;
  const shown = dragged ?? page.current ?? last;
  const at = Math.max(0, versions.findIndex(({ n }) => n === shown));
  const place = (index: number) => `${versions.length > 1 ? (index / (versions.length - 1)) * 100 : 100}%`;
  useEffect(() => () => clearTimeout(timer.current), []);

  // The publish dialog just finished: show the link it made.
  const published = useArtifactPublish((s) => (s.state.phase === "done" ? s.state.page.url : null));
  useEffect(() => {
    if (published) void refresh(page.path);
  }, [published, page.path, refresh]);

  const go = (n: number) => {
    setDragged(n);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      if (n === page.current) setDragged(null);
      else void restore(page.path, n).finally(() => setDragged(null));
    }, SETTLE_MS);
  };
  const openMenu = (event: React.MouseEvent<HTMLElement>, kind: "versions" | "more") => {
    const box = event.currentTarget.getBoundingClientRect();
    setMenu({ kind, x: box.right - (kind === "versions" ? VERSIONS_WIDTH : 0), y: box.top - 8 });
  };

  return (
    <div role="toolbar" aria-label={page.title} className="flex h-9 items-center gap-2 text-small text-fg-2">
      <IconButton size="sm" icon="shrink" label={t("views.artifacts.back")} shortcut="Esc" onClick={() => close(sessionKey)} />
      {versions.length > 1 ? (
        <div className="group/time relative h-7 min-w-0 flex-1">
          <div aria-hidden className="absolute inset-x-[7px] top-[13px] h-0.5 rounded-full bg-line-strong">
            <span className="absolute inset-y-0 left-0 rounded-full bg-fg-1" style={{ width: place(at) }} />
            {versions.map(({ n }, index) => (
              <span key={n} className={kx("absolute -top-[3px] -ml-1 size-2 rounded-full", index <= at ? "bg-fg-1" : "bg-fg-3")} style={{ left: place(index) }} />
            ))}
            <span className="absolute -top-1.5 -ml-[7px] size-3.5 rounded-full bg-fg-1 group-focus-within/time:outline-2 group-focus-within/time:outline-offset-2 group-focus-within/time:outline-fg-1" style={{ left: place(at) }} />
          </div>
          <input
            type="range"
            min={0}
            max={versions.length - 1}
            step={1}
            value={at}
            disabled={working}
            title={working ? t("views.artifacts.versionsBusy") : undefined}
            aria-label={t("views.artifacts.versions")}
            aria-valuetext={versionName(t, shown, versions[at]?.request)}
            onChange={(event) => go(versions[Number(event.target.value)].n)}
            className="absolute inset-0 m-0 w-full opacity-0 enabled:cursor-pointer"
          />
        </div>
      ) : (
        <span className="flex-1" />
      )}
      {working ? (
        <span role="status" className="max-w-[330px] truncate px-2.5 text-fg-3">{t("views.artifacts.working")}</span>
      ) : versions.length > 1 ? (
        <button
          type="button"
          aria-haspopup="menu"
          title={t("views.artifacts.versions")}
          onClick={(event) => openMenu(event, "versions")}
          className="flex h-7.5 max-w-[330px] min-w-0 cursor-pointer items-center gap-1.5 rounded-[9px] pr-1.5 pl-2.5 text-fg-1 transition-colors duration-(--k-dur-base) hover:bg-hover"
        >
          <span className="truncate">{versionName(t, shown, versions[at]?.request)}</span>
          <Icon name="collapse" size="inline" className="shrink-0 rotate-180 text-fg-3" />
        </button>
      ) : null}
      <IconButton size="sm" icon="more" label={t("views.artifacts.more")} aria-haspopup="menu" onClick={(event) => openMenu(event, "more")} />
      {menu && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          width={menu.kind === "versions" ? VERSIONS_WIDTH : undefined}
          ariaLabel={t(`views.artifacts.${menu.kind}`)}
          onClose={() => setMenu(null)}
          entries={menu.kind === "versions" ? versionEntries(t, page, versions) : pageEntries(t, page, working)}
        />
      )}
    </div>
  );
}

/** The versions of a page, the newest first; picking one writes it to the file. */
export function versionEntries(t: TFunction, page: Artifact, list: readonly PageVersion[]): ContextMenuItems {
  return [...list].reverse().map(({ n, at: when, request }) => ({
    id: String(n),
    label: (
      <>
        <span className="block truncate">{request ?? t("views.artifacts.version", { n })}</span>
        <span className="k-tnum block text-small text-fg-3">
          {request ? `${t("views.artifacts.version", { n })}, ${relativeTime(when)}` : relativeTime(when)}
        </span>
      </>
    ),
    icon: <PageThumb path={page.path} version={n} width={96} height={48} className="my-0.5 rounded-[7px]" />,
    checked: n === page.current,
    onSelect: () => {
      if (n !== page.current) void useArtifacts.getState().restore(page.path, n);
    },
  }));
}

/** What else can be done with a page. */
export function pageEntries(t: TFunction, page: Artifact, working: boolean): ContextMenuItems {
  const url = page.publishedUrl;
  return [
    {
      id: "publish",
      label: t(url ? "files.artifact.update" : "files.artifact.publish"),
      icon: <Icon name="remoteApi" />,
      disabled: working || page.missing,
      onSelect: () => void useArtifactPublish.getState().request(page.path),
    },
    ...(url
      ? [{ id: "published", label: t("views.artifacts.openPublished"), icon: <Icon name="toolWeb" />, onSelect: () => openLink(url) }]
      : []),
    {
      id: "browser",
      label: t("files.openInBrowser"),
      icon: <Icon name="toolWeb" />,
      disabled: page.missing,
      onSelect: () => void ipc.openInBrowser(page.path).catch(() => {}),
    },
    {
      id: "source",
      label: t("views.artifacts.source"),
      icon: <Icon name="toolEdit" />,
      disabled: page.missing,
      onSelect: () => void useFilesStore.getState().openFile(page.path),
    },
    "separator",
    {
      id: "forget",
      label: t("views.artifacts.forget"),
      icon: <Icon name="close" />,
      onSelect: () => void useArtifacts.getState().forget(page.path),
    },
  ];
}

/** In the composer while a page is big: what is being talked about. */
export function PageChip({ sessionKey, page }: { sessionKey: string; page: Artifact }) {
  const { t } = useTranslation();
  return (
    <div className="mx-1 mb-1 flex h-9 w-fit max-w-full items-center gap-2 rounded-[10px] bg-selected pr-1 pl-1 text-small text-fg-1">
      <PageThumb key={page.current} path={page.path} width={52} height={28} className="rounded-[7px]" />
      <span className="truncate">{page.title}</span>
      <IconButton size="sm" icon="close" label={t("views.artifacts.back")} onClick={() => useArtifacts.getState().close(sessionKey)} />
    </div>
  );
}

const MAX_TILES = 3;

/** Pages out of sight, for the strip above the composer. */
export function useAwayPages(key: string, messages: readonly Message[], workspace: string): Artifact[] {
  const { placed }: Pages = usePages(key, messages, workspace);
  const items = useArtifacts((s) => s.items);
  const inView = useArtifacts((s) => s.inView);
  const end = messages.findLast((message) => message.role === "user")?.seq ?? null;
  return placed
    // Not drawn yet: one in the last answer is about to be on screen.
    .filter(({ live, path, turn }) => live && items[path] && (inView[path] === undefined ? turn !== end : !inView[path]))
    .map(({ path }) => items[path])
    .slice(-MAX_TILES);
}

export function PageTile({ sessionKey, page }: { sessionKey: string; page: Artifact }) {
  const { t } = useTranslation();
  return (
    <button
      type="button"
      title={t("views.artifacts.show", { name: page.title })}
      onClick={() => useArtifacts.getState().show(sessionKey, page.path)}
      className="k-fade mr-1 flex h-8 max-w-[220px] cursor-pointer items-center gap-2 rounded-[10px] bg-hover pr-2.5 pl-1 text-small text-fg-1 transition-colors duration-(--k-dur-base) hover:bg-selected"
    >
      <PageThumb key={page.current} path={page.path} width={45} height={24} className="rounded-[7px]" />
      <span className="truncate">{page.title}</span>
    </button>
  );
}
