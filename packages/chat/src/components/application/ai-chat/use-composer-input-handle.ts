import { useEffect, type MutableRefObject, type RefObject } from "react";
import {
  extractText,
  getCaretOffset,
  insertTextAtCaret,
  setCaretOffset,
} from "./file-tags";
import { findSlashTrigger } from "@thock/agents/features/skills/slash-commands";
import { type ComposerInputHandle } from "./ai-chat-composer";

/** A space, when what goes in at the caret would touch the word before it. */
function gapBefore(el: HTMLElement, afterBracket: boolean): string {
  const text = extractText(el);
  const caret = getCaretOffset(el);
  // A caret elsewhere means the end of the field: insertTextAtCaret.
  const before = caret < 0 ? text : text.slice(0, caret);
  return before === "" || (afterBracket ? /[\s([{"'«“]$/ : /\s$/).test(before) ? "" : " ";
}

/**
 * Publishes the composer's imperative input handle (focus + mention insertion
 * from the file tree + slash-picker shortcut) on the parent's `inputRef`;
 * clears it again on unmount.
 */
export function useComposerInputHandle({
  inputRef,
  editableRef,
  emitChange,
  syncTags,
  updateSlashTrigger,
  updateTriggers,
}: {
  inputRef?: MutableRefObject<ComposerInputHandle | null>;
  editableRef: RefObject<HTMLDivElement | null>;
  emitChange: () => void;
  syncTags: () => void;
  /** Re-derive the `/` trigger from the DOM after programmatic insertion. */
  updateSlashTrigger: () => boolean;
  /** Same for every picker. */
  updateTriggers: () => void;
}) {
  useEffect(() => {
    if (!inputRef) return;
    const handle: ComposerInputHandle = {
      focus: () => editableRef.current?.focus(),
      insertText: (text) => {
        const el = editableRef.current;
        if (!el) return;
        insertTextAtCaret(el, text);
        emitChange();
        syncTags();
      },
      insertReferences: (tokens) => {
        const el = editableRef.current;
        if (!el) return false;
        insertTextAtCaret(el, `${gapBefore(el, true)}${tokens.join(" ")} `);
        emitChange();
        syncTags();
        return true;
      },
      openMentionPicker: () => {
        const el = editableRef.current;
        if (!el) return;
        // Only after a space does `@` open the picker.
        const gap = gapBefore(el, false);
        el.focus();
        insertTextAtCaret(el, `${gap}@`);
        emitChange();
        syncTags();
        updateTriggers();
      },
      openSlashPicker: () => {
        const el = editableRef.current;
        if (!el) return;
        el.focus();
        // Append at the end: the trigger regex only accepts a line-start
        // `/`, so an arbitrary caret position mid-line could not open the
        // picker anyway.
        const text = extractText(el);
        setCaretOffset(el, text.length);
        if (!findSlashTrigger(text, text.length)) {
          insertTextAtCaret(el, text === "" || text.endsWith("\n") ? "/" : "\n/");
        }
        emitChange();
        syncTags();
        updateSlashTrigger();
        // The popover restores focus to the popover trigger when the add
        // menu unmounts — after our focus() above. Reclaim the field so
        // typing reaches it once the picker is open.
        requestAnimationFrame(() => editableRef.current?.focus());
      },
    };
    inputRef.current = handle;
    return () => {
      if (inputRef.current === handle) inputRef.current = null;
    };
  }, [inputRef, emitChange, syncTags, updateSlashTrigger, updateTriggers, editableRef]);
}
