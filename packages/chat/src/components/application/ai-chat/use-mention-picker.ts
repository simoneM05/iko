import {
  useCallback,
  useState,
  type Dispatch,
  type MutableRefObject,
  type RefObject,
  type SetStateAction,
} from "react";
import { namesChat } from "../../../features/chat/handoff/cite-chat";
import { extractText, findChatMentionTrigger, getCaretOffset, type MentionTrigger } from "./file-tags";
import { type FileMentionMenuHandle } from "./file-mention-menu";
import { useMentionIndexStore } from "@thock/files/features/files/mention-files";
import {
  useTriggerPicker,
  type TriggerState,
} from "./use-trigger-picker";

/** Active `@query` trigger: start offset, query text, popover x anchor. */
export type MentionTriggerState = TriggerState;

/** Popover width; shared by the caret clamp and the menu surface. */
const MENTION_MENU_WIDTH = 320;

/** Prefetch the file index on workspace switch, so the first `@` is instant. */
const prefetchMentionIndex = (root: string) =>
  useMentionIndexStore.getState().ensure(root);

/**
 * useMentionPicker — state for the composer's `@` file-mention picker: an
 * active trigger is `@` + query at the caret (findChatMentionTrigger). The menu
 * consumes arrows/Enter/Tab/Escape through mentionMenuRef; `left` anchors
 * the popover to the caret's x position and stays fixed while the query
 * grows. Selecting an entry (DOM mutation) stays in the composer — this hook
 * only tracks the trigger. Thin wrapper over useTriggerPicker.
 */
export function useMentionPicker({
  editableRef,
  wrapperRef,
  workspacePath,
  conversationKey,
  value,
  lastEmittedRef,
}: {
  editableRef: RefObject<HTMLDivElement | null>;
  wrapperRef: RefObject<HTMLDivElement | null>;
  workspacePath?: string;
  /** The conversation being written: its `@` cites the other chats. */
  conversationKey?: string;
  /** Controlled field value: external changes invalidate a live trigger. */
  value?: string;
  /** Last text the composer emitted upward; own echoes skip the reset. */
  lastEmittedRef: MutableRefObject<string>;
}): {
  mention: MentionTriggerState | null;
  setMention: Dispatch<SetStateAction<MentionTriggerState | null>>;
  mentionMenuRef: MutableRefObject<FileMentionMenuHandle | null>;
  /** Whether the caret is in a mention, shown or closed with Esc. */
  updateMentionTrigger: () => boolean;
  /** Closes the menu until another mention is started. */
  dismissMention: () => void;
  /** The mention at the caret, as this picker sees it. */
  findMention: (text: string, caret: number) => MentionTrigger | null;
} {
  const findMention = useCallback(
    (text: string, caret: number) =>
      findChatMentionTrigger(text, caret, (query) => conversationKey !== undefined && namesChat(conversationKey, query)),
    [conversationKey],
  );
  // Where the mention closed with Esc starts: typing on must not reopen it.
  const [dismissed, setDismissed] = useState<number | null>(null);
  const [prevValue, setPrevValue] = useState(value);
  if (value !== prevValue) {
    setPrevValue(value);
    // Another text altogether (sent, another conversation).
    if ((value ?? "") !== lastEmittedRef.current) setDismissed(null);
  }
  const { trigger, setTrigger, menuRef, updateTrigger } =
    useTriggerPicker<FileMentionMenuHandle>({
      editableRef,
      wrapperRef,
      workspacePath,
      value,
      lastEmittedRef,
      findTrigger: findMention,
      prefetch: prefetchMentionIndex,
      menuWidth: MENTION_MENU_WIDTH,
    });
  return {
    mention: trigger,
    setMention: setTrigger,
    mentionMenuRef: menuRef,
    updateMentionTrigger: useCallback(() => {
      const el = editableRef.current;
      const caret = el ? getCaretOffset(el) : -1;
      const text = el ? extractText(el) : "";
      const found = el && caret >= 0 ? findMention(text, caret) : null;
      if (found && found.start === dismissed) return true;
      // Out of it for a moment (the caret moved, no chat has these words):
      // still closed on the way back, until its `@` is gone.
      if (found || dismissed === null || text[dismissed] !== "@") setDismissed(null);
      return updateTrigger();
    }, [editableRef, findMention, dismissed, updateTrigger]),
    dismissMention: useCallback(() => {
      setDismissed(trigger?.start ?? null);
      setTrigger(null);
    }, [trigger, setTrigger]),
    findMention,
  };
}
