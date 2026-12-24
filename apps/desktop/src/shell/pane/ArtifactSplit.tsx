import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { useTranslation } from "react-i18next";
import { ArtifactPanel } from "@thock/chat/features/chat/artifact-panel/ArtifactPanel";
import { useArtifacts } from "@thock/chat/features/chat/artifact-panel/store";
import { readStoredNumber, writeStored } from "@thock/ipc/storage";
import { kx } from "@thock/ui/kit/primitives";

const SHARE_KEY = "thock.shell.artifactShare";
const MIN_SHARE = 30;
const MAX_SHARE = 70;
const clamp = (share: number) => Math.min(MAX_SHARE, Math.max(MIN_SHARE, share));

/**
 * The artifact beside the active conversation, and what it does to the rest
 * of the window: opening it folds the sidebar and closes the right pane, so
 * chat and page share the room. The sidebar's own setting is not touched: it
 * comes back as it was when the artifact closes, or as soon as the user opens
 * it.
 */
export function useArtifactSplit(input: {
  /** Key of the conversation on screen; null when another view is. */
  sessionKey: string | null;
  pane: string | null;
  closePane: () => void;
}) {
  const { sessionKey, pane, closePane } = input;
  const path = useArtifacts((s) => (sessionKey === null ? null : s.openByKey[sessionKey] ?? null));
  const shown = path !== null;
  const [folded, setFolded] = useState(false);

  useEffect(() => {
    setFolded(shown);
    if (shown) closePane();
  }, [shown, closePane]);

  // The other way round: a pane the user opens takes the artifact's place.
  const lastPane = useRef(pane);
  useEffect(() => {
    const opened = pane !== null && lastPane.current === null;
    lastPane.current = pane;
    if (opened && sessionKey !== null) useArtifacts.getState().close(sessionKey);
  }, [pane, sessionKey]);

  useEffect(() => {
    if (!shown || sessionKey === null) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      const panel = document.querySelector("[data-shell-artifact]");
      if (panel?.contains(document.activeElement)) useArtifacts.getState().close(sessionKey);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [shown, sessionKey]);

  const unfold = useCallback(() => setFolded(false), []);
  return { path, foldsSidebar: shown && folded, unfold };
}

/** Wide: a column at the right of the conversation with a draggable edge.
 *  Narrow: it covers the conversation. */
export function ArtifactSplit(props: { sessionKey: string; path: string; workspace: string | null; working: boolean; wide: boolean }) {
  const { t } = useTranslation();
  const [share, setShare] = useState(() => clamp(readStoredNumber(SHARE_KEY, 50)));
  const [dragging, setDragging] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);

  const save = (next: number) => {
    setShare(next);
    writeStored(SHARE_KEY, Math.round(next));
  };
  const onMove = (e: PointerEvent) => {
    const row = panelRef.current?.parentElement?.getBoundingClientRect();
    if (dragging && row?.width) setShare(clamp(((row.right - e.clientX) / row.width) * 100));
  };
  const onEnd = () => {
    if (!dragging) return;
    setDragging(false);
    save(share);
  };
  const onKey = (e: KeyboardEvent) => {
    const step = e.key === "ArrowLeft" ? 5 : e.key === "ArrowRight" ? -5 : 0;
    if (!step) return;
    e.preventDefault();
    save(clamp(share + step));
  };

  return (
    <div
      ref={panelRef}
      data-shell-artifact
      className={kx("k-fade flex min-h-0", props.wide ? "relative shrink-0 border-l border-line-subtle" : "absolute inset-0 z-20 bg-sheet")}
      style={props.wide ? { width: `${share}%` } : undefined}
    >
      {props.wide && (
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label={t("views.artifacts.resize")}
          aria-valuenow={Math.round(share)}
          aria-valuemin={MIN_SHARE}
          aria-valuemax={MAX_SHARE}
          tabIndex={0}
          onPointerDown={(e) => {
            e.preventDefault();
            e.currentTarget.setPointerCapture(e.pointerId);
            setDragging(true);
          }}
          onPointerMove={onMove}
          onPointerUp={onEnd}
          onLostPointerCapture={onEnd}
          onKeyDown={onKey}
          className={kx(
            "absolute inset-y-0 -left-1 z-10 w-2 cursor-col-resize outline-none after:absolute after:inset-y-0 after:left-[3px] after:w-0.5 after:transition-colors after:duration-(--k-dur-instant) hover:after:bg-accent-solid focus-visible:after:bg-accent-solid",
            dragging && "after:bg-accent-solid",
          )}
        />
      )}
      {/* The page is another document: it would swallow the drag. */}
      <div className={kx("flex min-h-0 min-w-0 flex-1", dragging && "pointer-events-none select-none")}>
        <ArtifactPanel sessionKey={props.sessionKey} path={props.path} workspace={props.workspace} working={props.working} />
      </div>
    </div>
  );
}
