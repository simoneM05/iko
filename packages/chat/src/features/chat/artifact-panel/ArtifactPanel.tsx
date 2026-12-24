import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { ipc, type Artifact } from "@thock/ipc";
import { openExternal } from "@thock/ipc/platform";
import { useArtifactPublish } from "@thock/files/features/files/artifact-publish";
import { useFilesStore } from "@thock/files/features/files/store";
import { ContextMenu, type ContextMenuEntry } from "@thock/ui/components/context-menu";
import { Button, Icon, IconButton, StatusMark, kx } from "@thock/ui/kit/primitives";
import { relativeTime } from "@thock/i18n/relative-time";
import { ArtifactCode } from "./ArtifactCode";
import { ArtifactFrame } from "./ArtifactFrame";
import { artifactsOf, useArtifacts } from "./store";

type Menu = { kind: "pages" | "versions" | "more"; x: number; y: number };

/**
 * The open artifact, beside the conversation: its live page, the versions it
 * has had, and publishing. It shows what is saved on disk and reloads when a
 * turn changes it (follow-edits.ts).
 */
export function ArtifactPanel(props: { sessionKey: string; path: string; workspace: string | null; working: boolean }) {
  const { t } = useTranslation();
  const { sessionKey, path, working } = props;
  const items = useArtifacts((s) => s.items);
  const reloadKey = useArtifacts((s) => s.reloads[path] ?? 0);
  const running = useArtifacts((s) => s.running[path] === true);
  const { open, close, refresh, restore, forget, run } = useArtifacts.getState();
  const draft = useArtifacts((s) => s.drafts[sessionKey]);
  const published = useArtifactPublish((s) => s.state.phase === "done" ? s.state.page.url : null);
  const [menu, setMenu] = useState<Menu | null>(null);
  const [shownAnyway, setShownAnyway] = useState<Record<string, true>>({});
  const [source, setSource] = useState<string | null>(null);
  const item = items[path];
  // A template waiting for its build: its code, not a broken page.
  const template = item?.placeholder === true && !item.missing && !shownAnyway[path];

  // The publish dialog just finished: show the link it made.
  useEffect(() => {
    if (published) void refresh(path);
  }, [published, path, refresh]);

  useEffect(() => {
    if (!template) return;
    let alive = true;
    setSource(null);
    ipc.readFile(path).then(
      (file) => {
        if (alive) setSource(file.text ?? "");
      },
      () => {
        if (alive) setSource("");
      },
    );
    return () => {
      alive = false;
    };
  }, [template, path, reloadKey]);

  if (!item && draft?.path === path) {
    return (
      <section aria-label={t("views.artifacts.panel")} className="flex min-h-0 min-w-0 flex-1 flex-col bg-sheet">
        <header className="flex h-10 shrink-0 items-center gap-1 border-b border-line-subtle pr-2 pl-3">
          <Icon name="artifact" className="shrink-0 text-fg-3" />
          <h2 className="min-w-0 truncate px-1.5 text-ui font-medium text-fg-1" title={path}>{path.split(/[\\/]/).pop()}</h2>
          {working && <StatusMark status="working" label={t("views.artifacts.working")} />}
          <span className="flex-1" />
          <IconButton size="sm" icon="close" label={t("views.artifacts.close")} shortcut="Esc" onClick={() => close(sessionKey)} />
        </header>
        <ArtifactCode text={draft.text} status={t("views.artifacts.writing")} follow />
      </section>
    );
  }

  if (!item) {
    return (
      <section aria-label={t("views.artifacts.panel")} className="flex min-h-0 min-w-0 flex-1 flex-col bg-sheet">
        <header className="flex h-10 shrink-0 items-center gap-1 border-b border-line-subtle pr-2 pl-3">
          <Icon name="artifact" className="shrink-0 text-fg-3" />
          <h2 className="min-w-0 flex-1 truncate px-1.5 text-ui font-medium text-fg-1">{path.split(/[\\/]/).pop()}</h2>
          <IconButton size="sm" icon="close" label={t("views.artifacts.close")} shortcut="Esc" onClick={() => close(sessionKey)} />
        </header>
        <div className="flex flex-col items-start gap-3 px-4 py-4 text-ui text-fg-2">
          <p className="break-words">{t("views.artifacts.outside", { path })}</p>
          <Button variant="primary" onClick={() => void open(sessionKey, path, props.workspace)}>{t("views.artifacts.allow")}</Button>
        </div>
      </section>
    );
  }
  const pages = artifactsOf(items, sessionKey);
  const at = (event: React.MouseEvent<HTMLElement>, kind: Menu["kind"]) => {
    const rect = event.currentTarget.getBoundingClientRect();
    setMenu({ kind, x: rect.left, y: rect.bottom + 4 });
  };
  const version = item.current ?? null;

  return (
    <section aria-label={t("views.artifacts.panel")} className="flex min-h-0 min-w-0 flex-1 flex-col bg-sheet">
      <header className="flex h-10 shrink-0 items-center gap-1 border-b border-line-subtle pr-2 pl-3">
        <Icon name="artifact" className="shrink-0 text-fg-3" />
        {pages.length > 1 ? (
          <Button variant="ghost" size="sm" className="min-w-0" aria-haspopup="menu" onClick={(e) => at(e, "pages")}>
            <span className="truncate">{item.title}</span>
            <Icon name="collapse" size="inline" />
          </Button>
        ) : (
          <h2 className="min-w-0 truncate px-1.5 text-ui font-medium text-fg-1" title={item.path}>{item.title}</h2>
        )}
        {working && <StatusMark status="working" label={t("views.artifacts.working")} />}
        <span className="flex-1" />
        {item.versions.length > 1 && (
          <Button variant="ghost" size="sm" className="shrink-0" aria-haspopup="menu" onClick={(e) => at(e, "versions")}>
            <span className="k-tnum">
              {version === null ? t("views.artifacts.versions") : t("views.artifacts.version", { n: version })}
            </span>
            <Icon name="collapse" size="inline" />
          </Button>
        )}
        <Button
          variant="secondary"
          size="sm"
          className="shrink-0"
          disabled={working || item.missing}
          onClick={() => void useArtifactPublish.getState().request(path)}
        >
          {t(item.publishedUrl ? "files.artifact.update" : "files.artifact.publish")}
        </Button>
        <IconButton size="sm" icon="refresh" label={t("common.refresh")} onClick={() => {
          useArtifacts.setState((s) => ({ reloads: { ...s.reloads, [path]: (s.reloads[path] ?? 0) + 1 } }));
          void refresh(path);
        }} />
        <IconButton size="sm" icon="more" label={t("views.artifacts.more")} aria-haspopup="menu" onClick={(e) => at(e, "more")} />
        <IconButton size="sm" icon="close" label={t("views.artifacts.close")} shortcut="Esc" onClick={() => close(sessionKey)} />
      </header>
      {item.missing ? (
        <p role="status" className="px-4 py-3 text-ui text-fg-2">
          {t("views.artifacts.missing", { path: item.path })}
        </p>
      ) : template ? (
        <ArtifactCode
          text={source ?? ""}
          status={t("views.artifacts.waitingBuild")}
          follow={false}
          action={
            <Button variant="secondary" size="sm" onClick={() => setShownAnyway((shown) => ({ ...shown, [path]: true }))}>
              {t("views.artifacts.showPage")}
            </Button>
          }
        />
      ) : (
        <>
          {item.hasScripts && !running && (
            <div role="status" className="flex shrink-0 items-center gap-3 border-b border-line-subtle bg-hover px-3 py-1.5 text-small text-fg-2">
              <span className="min-w-0 flex-1">{t("views.artifacts.scriptsOff")}</span>
              <Button variant="secondary" size="sm" onClick={() => run(path)}>{t("views.artifacts.run")}</Button>
            </div>
          )}
          <ArtifactFrame key={path} path={path} title={item.title} reloadKey={reloadKey} scripts={running} />
        </>
      )}
      {menu && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          ariaLabel={t(`views.artifacts.${menu.kind === "pages" ? "panel" : menu.kind}`)}
          onClose={() => setMenu(null)}
          entries={
            menu.kind === "pages"
              ? pages.map((page) => ({
                  id: page.path,
                  label: page.title,
                  icon: <Mark on={page.path === path} />,
                  onSelect: () => void open(sessionKey, page.path, page.workspace),
                }))
              : menu.kind === "versions"
                ? versionEntries(item, working)
                : moreEntries(item)
          }
        />
      )}
    </section>
  );

  function versionEntries(page: Artifact, busy: boolean): ContextMenuEntry[] {
    return [...page.versions].reverse().map(({ n, at: when }) => ({
      id: String(n),
      label: (
        <span className="flex items-baseline gap-3">
          <span className="k-tnum flex-1">{t("views.artifacts.version", { n })}</span>
          <span className="k-tnum text-small text-fg-3">{relativeTime(when)}</span>
        </span>
      ),
      icon: <Mark on={n === page.current} />,
      // Claude may be writing the same file right now.
      disabled: busy && n !== page.current,
      title: busy ? t("views.artifacts.versionsBusy") : undefined,
      onSelect: () => {
        if (n !== page.current) void restore(page.path, n);
      },
    }));
  }

  function moreEntries(page: Artifact): (ContextMenuEntry | "separator")[] {
    const url = page.publishedUrl;
    return [
      {
        id: "source",
        label: t("views.artifacts.source"),
        icon: <Icon name="toolEdit" />,
        disabled: page.missing,
        onSelect: () => void useFilesStore.getState().openFile(page.path),
      },
      {
        id: "browser",
        label: t("files.openInBrowser"),
        icon: <Icon name="toolWeb" />,
        disabled: page.missing,
        onSelect: () => void ipc.openInBrowser(page.path).catch(() => {}),
      },
      ...(url
        ? [{
            id: "published",
            label: t("views.artifacts.openPublished"),
            icon: <Icon name="remoteApi" />,
            onSelect: () => void openExternal(url),
          }]
        : []),
      "separator",
      {
        id: "forget",
        label: t("views.artifacts.forget"),
        icon: <Icon name="close" />,
        onSelect: () => void forget(page.path),
      },
    ];
  }
}

function Mark({ on }: { on: boolean }) {
  return <Icon name="done" className={kx("text-accent-text", !on && "invisible")} />;
}
