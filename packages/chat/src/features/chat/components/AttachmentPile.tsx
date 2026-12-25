import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import FileImage from "lucide-react/dist/esm/icons/file-image";
import X from "lucide-react/dist/esm/icons/x";
import { getFileTreeIconSvg } from "@thock/files/features/files/fileIcons";
import type { AttachmentRef } from "../attachment-refs";
import { useFileHead } from "./use-file-head";

/** One attachment, with what its sheet and its preview show. */
export interface AttachmentItem extends AttachmentRef {
  /** Lines, pixels or folder. */
  detail: string;
  /** A paste. */
  text?: string;
  /** The handover of another chat: Markdown, not a paste. */
  summary?: boolean;
  /** Thumbnail of an image: undefined while it loads, null when it is gone. */
  url?: string | null;
}

/** A sheet shows the first lines only. */
const sheetLines = (text: string) => text.slice(0, 600).split("\n").slice(0, 7).join("\n");

/** The user's own file, just attached, shows its first lines. In a sent
 *  message the path is text from the history: nothing is read until a click
 *  opens the preview. */
function FileFace({ item, own }: { item: AttachmentItem; own: boolean }) {
  const head = useFileHead(own ? item.id : null);
  const icon = useMemo(() => getFileTreeIconSvg(item.name, !item.name.includes(".")), [item.name]);
  if (head) return <span className="k-sheet-text">{sheetLines(head)}</span>;
  return <span className="k-sheet-icon" dangerouslySetInnerHTML={{ __html: icon }} />;
}

function Face({ item, own }: { item: AttachmentItem; own: boolean }) {
  if (item.kind === "file") return <FileFace item={item} own={own} />;
  if (item.kind === "text") return <span className="k-sheet-text">{sheetLines(item.text ?? "")}</span>;
  if (item.url) return <img src={item.url} alt="" className="size-full object-cover" loading="lazy" />;
  if (item.url === undefined) return <span className="block size-full animate-pulse bg-current opacity-10 motion-reduce:animate-none" />;
  return <span className="k-sheet-icon"><FileImage aria-hidden /></span>;
}

/**
 * The attachments of a message as a small pile of sheets beside its text.
 * A click fans it out; then each sheet opens, and in the composer can be
 * taken away. One sheet alone has nothing to fan out.
 */
export function AttachmentPile({ items, lit, onOpen, onRemove, className = "" }: {
  items: readonly AttachmentItem[];
  /** Token cited where the pointer or the focus is: its sheet stands out. */
  lit: string | null;
  onOpen: (item: AttachmentItem, sheet: HTMLElement) => void;
  onRemove?: (item: AttachmentItem) => void;
  className?: string;
}) {
  const { t } = useTranslation();
  const rootRef = useRef<HTMLDivElement>(null);
  const coverRef = useRef<HTMLButtonElement>(null);
  const [fanned, setFanned] = useState(false);
  const single = items.length === 1;
  const open = fanned || single;

  useEffect(() => {
    if (!fanned) return;
    // The preview of a sheet is part of the pile, although it floats.
    const onPress = (event: PointerEvent) => {
      const target = event.target as Element | null;
      if (rootRef.current?.contains(target) || target?.closest?.("[data-attachment-preview], dialog, [role=dialog]")) return;
      setFanned(false);
    };
    document.addEventListener("pointerdown", onPress);
    return () => document.removeEventListener("pointerdown", onPress);
  }, [fanned]);

  if (items.length === 0) return null;
  return (
    <div
      ref={rootRef}
      data-attachment-pile
      data-open={open || undefined}
      data-looking={(lit !== null && items.some((item) => item.token === lit)) || undefined}
      className={`k-pile ${className}`}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || !fanned) return;
        // Not the Esc that stops the turn.
        event.stopPropagation();
        event.preventDefault();
        setFanned(false);
        requestAnimationFrame(() => coverRef.current?.focus());
      }}
    >
      <div className="k-pile-sheets">
        {items.map((item) => (
          <span key={item.token} className="k-sheet" data-lit={item.token === lit || undefined}>
            <button
              type="button"
              title={item.kind === "file" ? item.id : item.name}
              aria-label={item.detail ? `${item.name}, ${item.detail}` : item.name}
              tabIndex={open ? undefined : -1}
              onClick={(event) => onOpen(item, event.currentTarget)}
              className="k-sheet-face"
            >
              <span className="k-sheet-body" aria-hidden><Face item={item} own={onRemove !== undefined} /></span>
              <span className="k-sheet-name">{item.name}</span>
            </button>
            {onRemove && (
              <button
                type="button"
                aria-label={t("chat.removeTag", { name: item.name })}
                tabIndex={open ? undefined : -1}
                onClick={() => onRemove(item)}
                className="k-sheet-remove"
              >
                <X className="size-3" aria-hidden />
              </button>
            )}
          </span>
        ))}
      </div>
      {!open && (
        <button
          ref={coverRef}
          type="button"
          aria-label={t("chat.attachmentCount", { count: items.length })}
          aria-expanded={false}
          onClick={() => {
            setFanned(true);
            // This button goes away: the focus moves to the first sheet.
            rootRef.current?.querySelector<HTMLElement>(".k-sheet-face")?.focus({ preventScroll: true });
          }}
          className="k-pile-cover"
        />
      )}
    </div>
  );
}
