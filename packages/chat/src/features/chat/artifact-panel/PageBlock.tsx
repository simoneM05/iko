import { memo, useEffect, useState, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import { ipc } from "@thock/ipc";
import { Button, Icon, kx } from "@thock/ui/kit/primitives";
import { ArtifactCode } from "./ArtifactCode";
import { ArtifactFrame } from "./ArtifactFrame";
import { LivePage } from "./LivePage";
import type { PageVersion } from "./page-places";
import { usePageSize } from "./page-size";
import { PageThumb } from "./PageThumb";
import { openLink } from "@thock/workbench/features/site/open-link";
import { offerSync, syncSpec, usePublishing } from "./sync";
import { useArtifacts } from "./store";

const NO_VERSIONS: PageVersion[] = [];
const nameOf = (path: string) => path.split(/[\\/]/).pop() ?? path;

/**
 * A page inside the answer that made it: drawn while the AI writes it, then
 * live. A click lets it fill the conversation, where the composer stays below
 * (PageBar). Its versions are always in sight under it.
 */
export const PageBlock = memo(function PageBlock({ sessionKey, path, workspace, versions = NO_VERSIONS, working, visible, room }: {
  sessionKey: string;
  path: string;
  workspace: string;
  versions?: PageVersion[];
  working: boolean;
  /** The conversation is on screen: a hidden one keeps no page running. */
  visible: boolean;
  /** What the page fills when it is big. */
  room: RefObject<HTMLElement | null>;
}) {
  const { t } = useTranslation();
  const item = useArtifacts((s) => s.items[path]);
  const publishing = usePublishing((s) => item?.id && s[item.id]);
  const draft = useArtifacts((s) => (s.drafts[sessionKey]?.path === path ? s.drafts[sessionKey] : undefined));
  const blocked = useArtifacts((s) => s.blocked[sessionKey] === path);
  const big = useArtifacts((s) => s.openByKey[sessionKey] === path && item !== undefined);
  const reloadKey = useArtifacts((s) => s.reloads[path] ?? 0);
  const allowed = useArtifacts((s) => s.running[path] === true);
  const { open, close, restore, allow, setInView } = useArtifacts.getState();
  const { slotRef, pageRef, style } = usePageSize(big, visible, room);
  const [shownAnyway, setShownAnyway] = useState(false);
  // The drawing stays under the finished page until that is on screen.
  const [drawing, setDrawing] = useState(draft?.text);
  if (draft && drawing !== draft.text) setDrawing(draft.text);
  const template = item?.placeholder === true && !item.missing && !shownAnyway;
  const source = useSource(template ? path : null, reloadKey);
  const title = item?.title ?? nameOf(path);
  const scripts = item !== undefined && (item.made || allowed);

  useEffect(() => {
    const slot = slotRef.current;
    if (!slot || !visible || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(([entry]) => setInView(path, entry.isIntersecting), { threshold: 0.15 });
    observer.observe(slot);
    return () => {
      observer.disconnect();
      setInView(path, false);
    };
  }, [path, visible, slotRef, setInView]);

  useEffect(() => {
    if (!big || !visible) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return;
      event.preventDefault();
      close(sessionKey);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [big, visible, close, sessionKey]);

  if (!item && !draft && blocked) {
    return (
      <div className="mt-1 flex flex-col items-start gap-3 rounded-[14px] bg-hover p-4 text-ui text-fg-2">
        <p className="break-words">{t("views.artifacts.outside", { path })}</p>
        <Button variant="primary" onClick={() => void allow(sessionKey, workspace || null)}>{t("views.artifacts.allow")}</Button>
      </div>
    );
  }
  const askRun = item?.hasScripts === true && !scripts && !template && !item.missing;

  return (
    <section aria-label={title} data-page={path} className="mt-1">
      {/* Its place in the answer keeps its height while the page is away. */}
      <div ref={slotRef} className={kx("relative", item?.missing ? "h-24" : "h-[clamp(260px,50vh,480px)]")}>
        <div ref={pageRef} style={style} className="group/page flex flex-col overflow-hidden rounded-[14px] bg-hover shadow-[inset_0_0_0_1px_var(--k-line-subtle)]">
          {item?.missing ? (
            <p role="status" className="m-auto px-4 text-ui break-all text-fg-2">{t("views.artifacts.missing", { path: item.path })}</p>
          ) : template ? (
            <ArtifactCode
              text={source}
              status={t("views.artifacts.waitingBuild")}
              follow={false}
              action={<Button variant="secondary" size="sm" onClick={() => setShownAnyway(true)}>{t("views.artifacts.showPage")}</Button>}
            />
          ) : (
            <div className="relative flex min-h-0 flex-1">
              {visible && drawing !== undefined && <LivePage text={drawing} title={title} />}
              {visible && item && (
                <ArtifactFrame path={path} title={title} reloadKey={reloadKey} scripts={scripts} onReady={() => setDrawing(undefined)} />
              )}
              {!big && item && (
                <button
                  type="button"
                  aria-label={t("views.artifacts.grow", { name: title })}
                  onClick={() => void open(sessionKey, path, workspace || null)}
                  className="absolute inset-0 cursor-pointer rounded-[14px]"
                />
              )}
              {!big && item && (
                <span aria-hidden className="pointer-events-none absolute top-2.5 right-2.5 grid size-8 place-items-center rounded-[10px] bg-[rgb(40_40_44/0.72)] text-white opacity-0 transition-opacity duration-(--k-dur-base) group-hover/page:opacity-100">
                  <Icon name="popOut" />
                </span>
              )}
            </div>
          )}
          {askRun && <ScriptsOff path={path} />}
        </div>
      </div>
      {item && !working && syncSpec(item, true) && (
        <div className="mt-1 flex flex-wrap items-center gap-2 text-small text-fg-2">
          {item.publishedUrl && <Button size="sm" variant="secondary" onClick={(event) => openLink(item.publishedUrl!, event)}>{t("views.artifacts.openPublished")}</Button>}
          {publishing ? <span role="status">{t("files.artifact.syncRunning")}</span>
            : item.sync && item.sync.url === item.publishedUrl && item.sync.version === item.current
              ? <span>{t("files.artifact.syncActive")}</span>
              : <Button size="sm" variant="secondary" onClick={() => offerSync(item)}>{t(item.publishedUrl ? "files.artifact.syncUpdate" : "files.artifact.syncStart")}</Button>}
        </div>
      )}
      {item && versions.length > 1 && (
        <VersionRow path={path} versions={versions} current={item.current} working={working} onPick={(n) => void restore(path, n)} />
      )}
      {!item && draft && <p role="status" className="sr-only">{t("views.artifacts.writing")}</p>}
    </section>
  );
});

/** Under a page whose scripts wait for the user's word. */
export function ScriptsOff({ path }: { path: string }) {
  const { t } = useTranslation();
  return (
    <div role="status" className="relative flex shrink-0 items-center gap-3 border-t border-line-subtle bg-sheet py-1.5 pr-2 pl-3.5 text-small text-fg-2">
      <span className="min-w-0 flex-1">{t("views.artifacts.scriptsOff")}</span>
      <Button variant="secondary" size="sm" onClick={() => useArtifacts.getState().run(path)}>{t("views.artifacts.run")}</Button>
    </div>
  );
}

/** The code of a template that waits for its build. */
function useSource(path: string | null, reloadKey: number): string {
  const [source, setSource] = useState("");
  useEffect(() => {
    if (path === null) return;
    let alive = true;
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
  }, [path, reloadKey]);
  return source;
}

/** One small picture per version, with the request that asked for it. */
function VersionRow({ path, versions, current, working, onPick }: {
  path: string;
  versions: PageVersion[];
  current: number | null;
  working: boolean;
  onPick: (n: number) => void;
}) {
  const { t } = useTranslation();
  const [row, setRow] = useState<HTMLDivElement | null>(null);
  // The newest is at the end, and that is what one looks for.
  useEffect(() => {
    if (row) row.scrollLeft = row.scrollWidth;
  }, [row, versions.length]);
  return (
    <div ref={setRow} role="group" aria-label={t("views.artifacts.versions")} className="mt-2.5 flex gap-2 overflow-x-auto p-0.5">
      {versions.map(({ n, request }) => (
        <button
          key={n}
          type="button"
          aria-pressed={n === current}
          // The AI may be writing the same file right now.
          disabled={working && n !== current}
          title={working && n !== current ? t("views.artifacts.versionsBusy") : versionName(t, n, request)}
          onClick={() => {
            if (n !== current) onPick(n);
          }}
          className={kx(
            "w-[146px] shrink-0 rounded-xl p-1 pb-2 text-left text-small transition-colors duration-(--k-dur-base) enabled:cursor-pointer disabled:opacity-50",
            n === current ? "bg-selected text-fg-1" : "text-fg-3 enabled:hover:bg-hover enabled:hover:text-fg-1",
          )}
        >
          <PageThumb path={path} version={n} width={138} height={62} className="rounded-[9px]" />
          <span className="flex gap-[7px] px-1.5 pt-2">
            <b className="k-tnum font-semibold">{n}</b>
            <span className="truncate">{request}</span>
          </span>
        </button>
      ))}
    </div>
  );
}

export function versionName(t: (key: string, options?: Record<string, unknown>) => string, n: number, request: string | null | undefined): string {
  const version = t("views.artifacts.version", { n });
  return request ? `${version}, ${request}` : version;
}

/** What an answer keeps of a page that a later one changed: the version it
 *  made, one click from being the page again. */
export const PageCard = memo(function PageCard({ sessionKey, path, version, request, working }: {
  sessionKey: string;
  path: string;
  version: number;
  request: string | null | undefined;
  working: boolean;
}) {
  const { t } = useTranslation();
  const current = useArtifacts((s) => s.items[path]?.current === version);
  const title = useArtifacts((s) => s.items[path]?.title);
  if (title === undefined) return null;
  const { restore, show } = useArtifacts.getState();
  return (
    <button
      type="button"
      disabled={working && !current}
      title={working && !current ? t("views.artifacts.versionsBusy") : undefined}
      onClick={() => {
        if (!current) void restore(path, version);
        show(sessionKey, path);
      }}
      className="mt-1 flex w-[min(400px,100%)] items-center gap-3 rounded-xl bg-hover p-1.5 pr-3.5 text-left text-ui text-fg-1 transition-colors duration-(--k-dur-base) enabled:cursor-pointer enabled:hover:bg-selected disabled:opacity-50"
    >
      <PageThumb path={path} version={version} width={104} height={52} className="rounded-[7px]" />
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium">{request ?? title}</span>
        <span className="k-tnum mt-0.5 block text-small text-fg-3">{t("views.artifacts.version", { n: version })}</span>
      </span>
    </button>
  );
});
