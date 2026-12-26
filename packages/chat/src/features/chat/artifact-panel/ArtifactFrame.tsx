import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ipc } from "@thock/ipc";
import { openFilePreview, previewUrl } from "@thock/ipc/preview-url";
import { PREVIEW_SANDBOX } from "@thock/files/features/files/HtmlPreview";
import { kx } from "@thock/ui/kit/primitives";

interface Page {
  key: string;
  url: string;
  sandbox: string;
  loaded: boolean;
}

/** A frame that never reports its load must not hold back the new page. */
const SWAP_TIMEOUT_MS = 4000;
/** The page before stays under the new one while that fades in. */
const FADE_MS = 250;

/**
 * The page, over the isolated `thock-preview` protocol (see HtmlPreview).
 * `scripts` off renders it with an empty sandbox: nothing in it runs. On a
 * reload the old page stays on screen until the new one has loaded, so
 * repeated edits do not flash.
 */
export function ArtifactFrame(props: {
  path: string;
  title: string;
  reloadKey: number;
  scripts: boolean;
  /** A saved version instead of the file as it is now. */
  version?: number;
  /** A picture of the page: not reachable by pointer, keyboard or reader. */
  decorative?: boolean;
  /** The page is on screen. */
  onReady?: () => void;
}) {
  const { t } = useTranslation();
  const { path, reloadKey, scripts, version } = props;
  const [pages, setPages] = useState<Page[]>([]);
  const [failed, setFailed] = useState(false);
  const onReady = useRef(props.onReady);
  onReady.current = props.onReady;

  useEffect(() => {
    let alive = true;
    const url = version === undefined ? openFilePreview(path) : ipc.artifactVersionOpen(path, version).then(previewUrl);
    url
      .then((address) => {
        if (!alive) return;
        const page = { key: `${path}:${version ?? ""}:${reloadKey}:${scripts}`, url: address, sandbox: scripts ? PREVIEW_SANDBOX : "", loaded: false };
        setFailed(false);
        setPages((now) => [...now.filter((old) => old.loaded && old.key !== page.key).slice(-1), page]);
      })
      .catch(() => {
        if (alive) setFailed(true);
      });
    return () => {
      alive = false;
    };
  }, [path, reloadKey, scripts, version]);

  const last = pages.at(-1);
  const waiting = last && !last.loaded ? last.key : null;
  const over = last?.loaded && pages.length > 1 ? last.key : null;
  const settle = (key: string) => setPages((now) => now.map((page) => (page.key === key && !page.loaded ? { ...page, loaded: true } : page)));
  useEffect(() => {
    if (waiting === null) return;
    const timer = setTimeout(() => settle(waiting), SWAP_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [waiting]);
  useEffect(() => {
    if (over === null) return;
    const timer = setTimeout(() => setPages((now) => now.filter((page) => page.key === over)), FADE_MS);
    return () => clearTimeout(timer);
  }, [over]);
  const ready = last?.loaded === true;
  useEffect(() => {
    if (ready) onReady.current?.();
  }, [ready]);

  if (failed) {
    return props.decorative ? null : (
      <p role="alert" className="relative size-full bg-sheet px-4 py-3 text-ui text-fg-2">
        {t("files.htmlPreviewUnavailable")}
      </p>
    );
  }
  return (
    <div className="relative min-h-0 w-full flex-1">
      {/* The paper of a page that sets no colour. Off the edge, or it would
          draw a light line around the round corners of a dark one. */}
      {pages.some((page) => page.loaded) && (
        <span aria-hidden className={kx("absolute bg-white", props.decorative ? "inset-2 rounded-[72px]" : "inset-px rounded-[13px]")} />
      )}
      {pages.map((page) => (
        <iframe
          key={page.key}
          src={page.url}
          title={props.title}
          sandbox={page.sandbox}
          aria-hidden={props.decorative || page !== last || undefined}
          tabIndex={props.decorative ? -1 : undefined}
          onLoad={() => settle(page.key)}
          className={kx(
            "absolute inset-0 size-full border-0",
            props.decorative && "pointer-events-none",
            page.loaded ? "k-fade" : "invisible",
          )}
        />
      ))}
    </div>
  );
}
