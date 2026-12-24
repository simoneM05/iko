import { useEffect, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { Artifact } from "@thock/ipc";
import { Icon } from "@thock/ui/kit/primitives";
import { relativeTime } from "@thock/i18n/relative-time";
import { ArtifactFrame } from "./ArtifactFrame";
import { useArtifacts } from "./store";

/** Pages drawn small in their cards; further ones show the icon, so a long
 *  list does not keep dozens of documents alive. */
const MAX_PICTURES = 12;
const PICTURE_SCALE = 0.25;

/** Every artifact, most recently changed first. Pictures run no scripts. */
export function ArtifactGallery(props: { onOpen: (item: Artifact) => void; empty: ReactNode }) {
  const { t } = useTranslation();
  const items = useArtifacts((s) => s.items);
  const loaded = useArtifacts((s) => s.loaded);
  useEffect(() => void useArtifacts.getState().load(), []);
  const list = Object.values(items).sort((a, b) => b.updatedAt - a.updatedAt);
  if (!loaded) return null;
  if (list.length === 0) return props.empty;
  return (
    <ul role="list" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {list.map((item, index) => (
        <li key={item.path} className="min-w-0">
          <button
            type="button"
            title={item.path}
            onClick={() => props.onOpen(item)}
            className="flex w-full cursor-pointer flex-col overflow-hidden rounded-lg border border-line bg-sheet text-left transition-[border-color,box-shadow] duration-(--k-dur-base) hover:border-line-strong hover:shadow-popover"
          >
            <span aria-hidden className="relative flex h-[144px] w-full shrink-0 items-center justify-center overflow-hidden border-b border-line bg-frame text-fg-3">
              {index < MAX_PICTURES && !item.missing ? (
                <span
                  className="absolute top-0 left-0 flex"
                  style={{
                    width: `${100 / PICTURE_SCALE}%`,
                    height: `${100 / PICTURE_SCALE}%`,
                    transform: `scale(${PICTURE_SCALE})`,
                    transformOrigin: "0 0",
                  }}
                >
                  <ArtifactFrame path={item.path} title={item.title} reloadKey={item.updatedAt} scripts={false} decorative />
                </span>
              ) : (
                <Icon name="artifact" size="empty" />
              )}
            </span>
            <span className="truncate px-3 pt-2.5 text-ui font-medium text-fg-1">{item.title}</span>
            <span className="flex gap-2 px-3 pt-0.5 pb-2.5 text-small text-fg-3">
              <span className="min-w-0 flex-1 truncate">
                {item.missing
                  ? t("views.artifacts.missingShort")
                  : item.publishedUrl
                    ? t("views.artifacts.published")
                    : item.workspace?.split(/[\\/]/).pop() ?? item.name}
              </span>
              <span className="k-tnum">{relativeTime(item.updatedAt)}</span>
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}
