import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import Maximize2 from "lucide-react/dist/esm/icons/maximize-2";
import { Dropdown, DropdownPopover } from "@thock/ui/components/base/dropdown/dropdown";
import { ImageLightbox } from "@thock/ui/components/base/image-lightbox";
import { PopoverAnchor } from "@thock/ui/shadcn/popover";
import { GlassDialog } from "../context-map/GlassDialog";
import { TextEditor } from "../context-map/TextEditor";
import { openChatFilePath } from "../open-chat-file";
import type { AttachmentItem } from "./AttachmentPile";
import { loadOriginalImage } from "./message-image-urls";
import { useFileHead } from "./use-file-head";

const PREVIEW_CHARS = 1500;

/** The full image: the thumbnail until it arrives, or if it never does. */
function useOriginal(item: AttachmentItem): string | null {
  const [original, setOriginal] = useState<string | null>(null);
  const { id, kind, url } = item;
  useEffect(() => {
    if (kind !== "image" || !url) return;
    let live = true;
    void loadOriginalImage(id, url).then((src) => {
      if (live) setOriginal(src);
    });
    return () => {
      live = false;
    };
  }, [id, kind, url]);
  return original ?? url ?? null;
}

/**
 * One attachment, opened beside the sheet or the chip that was clicked: name,
 * size and content. A click on the content shows it whole: an image on the
 * full window, a paste in the dialog where it can be changed before it is
 * sent, a file in its own tab.
 */
export function AttachmentPreview({ item, anchor, workspacePath, onClose, onChangeText }: {
  item: AttachmentItem;
  anchor: HTMLElement;
  workspacePath: string;
  onClose: () => void;
  /** Absent once sent. An emptied text is removed. */
  onChangeText?: (id: string, text: string) => void;
}) {
  const { t } = useTranslation();
  const [whole, setWhole] = useState(false);
  const [size, setSize] = useState("");
  const src = useOriginal(item);
  const head = useFileHead(item.kind === "file" ? item.id : null);
  const text = item.kind === "text" ? item.text : head;
  // A chip is rebuilt with its text: keep the place it had.
  const place = useRef(anchor.getBoundingClientRect());
  const virtual = useRef({
    getBoundingClientRect: () => {
      if (anchor.isConnected) place.current = anchor.getBoundingClientRect();
      return place.current;
    },
  });

  if (whole && item.kind === "image" && src) return <ImageLightbox src={src} name={item.name} onClose={onClose} />;
  if (whole && item.kind === "text") {
    return (
      <GlassDialog title={item.name} detail={item.detail} onClose={onClose}>
        <TextEditor
          text={item.text ?? ""}
          workspacePath={workspacePath}
          label={item.name}
          plain={!item.summary}
          onSave={onChangeText && ((next) => {
            onChangeText(item.id, next);
            if (!next.trim()) onClose();
            return null;
          })}
        />
      </GlassDialog>
    );
  }

  const canOpen = item.kind === "image" ? src !== null : item.kind === "text" || workspacePath !== "";
  const openWhole = () => {
    if (item.kind !== "file") {
      setWhole(true);
      return;
    }
    openChatFilePath(item.id, workspacePath);
    onClose();
  };
  return (
    <Dropdown
      isOpen
      onOpenChange={(open) => {
        if (open) return;
        onClose();
        // There is no trigger for the focus to go back to: the sheet, or the
        // field its chip is in.
        (anchor.closest<HTMLElement>("[contenteditable=true]") ?? anchor).focus({ preventScroll: true });
      }}
    >
      <PopoverAnchor virtualRef={virtual} />
      <DropdownPopover aria-label={item.name} placement="top start" offset={8} className="k-glass-host">
        <div data-attachment-preview className="k-glass w-[320px] max-w-[calc(100vw-32px)] p-1.5">
          <div className="flex h-8 items-center gap-3 px-2.5 text-[13.5px] leading-5">
            <span className="min-w-0 truncate font-medium" title={item.name}>{item.name}</span>
            <span className="ml-auto min-w-0 truncate text-[12.5px] text-muted-foreground tabular-nums" title={item.kind === "file" ? item.id : undefined}>
              {item.detail || size}
            </span>
            {canOpen && (
              <button
                type="button"
                aria-label={t("chat.openAttachment")}
                title={t("chat.openAttachment")}
                onClick={openWhole}
                className="-mr-1 flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-(--k-glass-hover) hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60"
              >
                <Maximize2 className="size-3.5" aria-hidden />
              </button>
            )}
          </div>
          {item.kind === "image" && src ? (
            <img
              src={src}
              alt={item.name}
              onClick={openWhole}
              onLoad={(event) => {
                // A thumbnail's pixels are not the picture's.
                const { naturalWidth, naturalHeight, src: shown } = event.currentTarget;
                if (shown !== item.url || !item.id.startsWith("thock-image:")) setSize(`${naturalWidth} × ${naturalHeight}`);
              }}
              className="max-h-[260px] w-full cursor-zoom-in rounded-xl object-contain"
            />
          ) : text ? (
            <pre className="k-sheet-preview">{text.slice(0, PREVIEW_CHARS)}</pre>
          ) : (
            <p className="px-2.5 pt-1 pb-2 text-[12.5px] leading-5 text-muted-foreground">{t("chat.attachmentNoPreview")}</p>
          )}
        </div>
      </DropdownPopover>
    </Dropdown>
  );
}
