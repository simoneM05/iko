import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { openFilePreview } from "@thock/ipc/preview-url";
import { PREVIEW_SANDBOX } from "@thock/files/features/files/HtmlPreview";
import { kx } from "@thock/ui/kit/primitives";

interface Page {
  key: string;
  url: string;
  sandbox: string;
}

/** A frame that never reports its load must not hold back the new page. */
const SWAP_TIMEOUT_MS = 4000;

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
  /** Picture in the gallery: not reachable by pointer, keyboard or reader. */
  decorative?: boolean;
}) {
  const { t } = useTranslation();
  const { path, reloadKey, scripts } = props;
  const [shown, setShown] = useState<Page | null>(null);
  const [next, setNext] = useState<Page | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    openFilePreview(path)
      .then((url) => {
        if (!alive) return;
        setFailed(false);
        setNext({ key: `${path}:${reloadKey}:${scripts}`, url, sandbox: scripts ? PREVIEW_SANDBOX : "" });
      })
      .catch(() => {
        if (alive) setFailed(true);
      });
    return () => {
      alive = false;
    };
  }, [path, reloadKey, scripts]);

  useEffect(() => {
    if (!next) return;
    const timer = setTimeout(() => settle(next), SWAP_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [next]);

  const settle = (page: Page) => {
    setShown(page);
    setNext((current) => (current?.key === page.key ? null : current));
  };

  if (failed) {
    return props.decorative ? null : (
      <p role="alert" className="px-4 py-3 text-ui text-fg-2">
        {t("files.htmlPreviewUnavailable")}
      </p>
    );
  }
  const pages = [shown, next].filter(
    (page, at, all): page is Page => page !== null && all.findIndex((p) => p?.key === page.key) === at,
  );
  return (
    <div className="relative min-h-0 w-full flex-1 bg-white">
      {pages.map((page) => (
        <iframe
          key={page.key}
          src={page.url}
          title={props.title}
          sandbox={page.sandbox}
          aria-hidden={props.decorative || page !== pages[0] || undefined}
          tabIndex={props.decorative ? -1 : undefined}
          onLoad={() => settle(page)}
          className={kx(
            "absolute inset-0 size-full border-0",
            props.decorative && "pointer-events-none",
            shown !== null && page.key !== shown.key && "invisible",
          )}
        />
      ))}
    </div>
  );
}
