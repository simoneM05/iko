import { PlainButton } from "./buttons/plain-button";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import ImageIcon from "lucide-react/dist/esm/icons/image";

/**
 * Click-to-load gate for remote images inside rendered Markdown (chat replies,
 * file previews). An `<img src="https://…">` would otherwise fetch the moment
 * it renders, telling the remote host that this machine opened the reply — a
 * tracking pixel in model output or in a cloned README is enough. Remote
 * sources therefore render as a button naming the host; one click loads that
 * image (decision of ticket #61). Local, `data:`, `blob:` and asset-protocol
 * sources never reach this component.
 *
 * Approvals are remembered per URL for the session, so a virtualized row that
 * scrolls away and back does not ask again.
 */

const approved = new Set<string>();

/** http(s) sources leave the machine — except `localhost` and `*.localhost`,
 *  which is where Tauri serves its own protocols on Windows
 *  (`http://asset.localhost/…` for local files). */
export function isRemoteImageSrc(src: string): boolean {
  const trimmed = src.trim();
  if (!/^https?:\/\//i.test(trimmed)) return false;
  try {
    const host = new URL(trimmed).hostname.toLowerCase();
    return host !== "localhost" && !host.endsWith(".localhost");
  } catch {
    return true;
  }
}

/** Host shown on the button; the raw source when it does not parse. */
export function remoteImageHost(src: string): string {
  try {
    return new URL(src).host || src;
  } catch {
    return src;
  }
}

export function RemoteImage({
  src,
  alt = "",
  title,
  className,
}: {
  src: string;
  alt?: string;
  title?: string;
  /** Class of the loaded `<img>`. */
  className?: string;
}) {
  const { t } = useTranslation();
  // Keyed by URL: a row recycled for another image must not inherit the click.
  const [clicked, setClicked] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const loaded = clicked === src || approved.has(src);

  if (loaded && failed !== src) {
    return (
      <img
        src={src}
        alt={alt}
        title={title}
        className={className}
        referrerPolicy="no-referrer"
        onError={() => setFailed(src)}
      />
    );
  }
  if (loaded) {
    return alt ? <span className="md-image-fallback">{alt}</span> : null;
  }
  const host = remoteImageHost(src);
  return (
    <PlainButton
      className="remote-image-gate inline-flex max-w-full items-center gap-1.5 rounded-md border border-separator-border px-2 py-1 text-left text-text-secondary hover:text-text-primary"
      title={src}
      data-remote-image={src}
      onClick={() => {
        approved.add(src);
        setClicked(src);
      }}
    >
      <ImageIcon aria-hidden className="size-4 shrink-0" />
      <span className="min-w-0 truncate">
        {t("common.loadRemoteImage", { host })}
        {alt ? ` · ${alt}` : ""}
      </span>
    </PlainButton>
  );
}

/** Test hook: approvals are module-level and must not leak between cases. */
export function resetRemoteImageApprovalsForTests() {
  approved.clear();
}
