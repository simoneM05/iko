import { Fragment, useMemo, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { PlainButton } from "@thock/ui/components/base/buttons/plain-button";
import { parseTextReferenceLocation } from "@thock/files/features/files/text-reference";
import { joinPath, useFilesStore } from "@thock/files/features/files/store";
import { attachmentLabels, pathName, sentRefs, splitReferences, type SentPrompt, type TextPiece } from "../attachment-refs";
import { describeRefs } from "./attachment-items";
import { AttachmentPile, type AttachmentItem } from "./AttachmentPile";
import { openCitedChat } from "../handoff/cited-chat";
import { AttachmentPreview } from "./AttachmentPreview";
import { CollapsibleMessage } from "./CollapsibleMessage";
import { useImageUrls } from "./message-image-urls";
import { useTimelineVisible } from "./timeline-visibility";

const NO_IMAGES: string[] = [];

/** Body of a sent message: the pile of what was attached and the sentence,
 *  with its references as chips. Older messages name nothing in the sentence;
 *  their attachments are in the pile all the same. */
export function MessageAttachments({ sent, images = NO_IMAGES, workspacePath }: {
  sent: SentPrompt;
  images?: string[];
  workspacePath: string;
}) {
  const { t } = useTranslation();
  const visible = useTimelineVisible();
  const refs = useMemo(() => sentRefs(sent, images, attachmentLabels(t)), [sent, images, t]);
  const imageIds = useMemo(() => refs.filter((ref) => ref.kind === "image").map((ref) => ref.id), [refs]);
  const urls = useImageUrls(imageIds);
  const items = useMemo(
    () => describeRefs(refs, { texts: sent.texts, workspacePath, t, urlOf: (id) => urls[id], sent: true }),
    [refs, sent, workspacePath, t, urls],
  );
  // A cited chat is its name in the sentence, and nothing beside it.
  const sheets = useMemo(() => items.filter((item) => !item.chat), [items]);
  const [lit, setLit] = useState<string | null>(null);
  const [opened, setOpened] = useState<{ item: AttachmentItem; anchor: HTMLElement } | null>(null);
  // A kept-alive timeline hides with visibility: what floats would stay on
  // screen, over another conversation. Going back must not reopen it.
  if (opened && !visible) setOpened(null);
  const current = opened && (items.find((item) => item.token === opened.item.token) ?? opened.item);

  const reference = (piece: TextPiece, key: number): ReactNode => {
    if (!piece.ref && !piece.path) return <Fragment key={key}>{piece.text}</Fragment>;
    const item: AttachmentItem = items.find((entry) => entry.token === piece.text) ?? {
      kind: "file",
      id: piece.path ?? "",
      name: pathName(piece.path ?? ""),
      token: piece.text,
      detail: "",
    };
    const open = (chip: HTMLElement) => (item.chat ? openCitedChat(item.chat, item.name) : setOpened({ item, anchor: chip }));
    return (
      // Not a <button>: its name must stay selectable with the sentence.
      <span
        key={key}
        role="button"
        tabIndex={0}
        title={item.kind === "file" ? item.id : item.hint}
        data-chat={item.chat ? "" : undefined}
        data-unread={item.unread}
        onClick={(event) => open(event.currentTarget)}
        onKeyDown={(event) => {
          if (event.key !== "Enter" && event.key !== " ") return;
          event.preventDefault();
          open(event.currentTarget);
        }}
        onMouseEnter={() => setLit(item.token)}
        onMouseLeave={() => setLit(null)}
        onFocus={() => setLit(item.token)}
        onBlur={() => setLit(null)}
        className="k-ref outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        {item.name}
      </span>
    );
  };
  const pieces = (text: string) => splitReferences(text, refs).map(reference);

  const { text } = sent;
  const lines = text.includes("#L") && workspacePath ? text.split("\n") : null;
  const body = lines
    ? lines.map((line, index) => {
        const location = lines[index + 1]?.startsWith("> ") ? parseTextReferenceLocation(line) : null;
        return (
          <Fragment key={index}>
            {location ? (
              <PlainButton
                className="max-w-full text-left underline underline-offset-2"
                onClick={() => void useFilesStore.getState().openFile(joinPath(workspacePath, location.path), { from: location.from, to: location.to })}
              >
                {line}
              </PlainButton>
            ) : pieces(line)}
            {index < lines.length - 1 ? "\n" : null}
          </Fragment>
        );
      })
    : pieces(text);

  const content = <CollapsibleMessage>{body}</CollapsibleMessage>;
  const preview = opened && current && visible && (
    <AttachmentPreview
      key={current.token}
      item={current}
      anchor={opened.anchor}
      workspacePath={workspacePath}
      onClose={() => setOpened(null)}
    />
  );
  if (sheets.length === 0) return <>{content}{preview}</>;
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-[18px] gap-y-3 py-1 sm:flex-nowrap">
      <AttachmentPile items={sheets} lit={lit} onOpen={(item, anchor) => setOpened({ item, anchor })} />
      {text.trim() && content}
      {preview}
    </div>
  );
}
