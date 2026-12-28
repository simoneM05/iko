import {
  useCallback,
  type Dispatch,
  type MutableRefObject,
  type RefObject,
  type SetStateAction,
} from "react";
import { useNavigate } from "react-router-dom";
import {
  useMentionPicker,
  type MentionTriggerState,
} from "./use-mention-picker";
import {
  useSlashPicker,
  type SlashTriggerState,
} from "./use-slash-picker";
import {
  useBotPicker,
  type BotTriggerState,
} from "./use-bot-picker";
import {
  usePromptPicker,
  type PromptTriggerState,
} from "./use-prompt-picker";
import {
  extractText,
  findMentionTrigger,
  getCaretOffset,
  insertTextAtCaret,
  mentionToken,
  setCaretOffset,
  setEditableContent,
} from "./file-tags";
import { findSlashTrigger } from "@thock/agents/features/skills/slash-commands";
import { type FileMentionMenuHandle } from "./file-mention-menu";
import { type SlashCommandMenuHandle } from "./slash-command-menu";
import { type BotMenuHandle } from "./bot-menu";
import {
  toSelectedBot,
  type BotMenuEntry,
} from "./bot-menu-model";
import {
  CREATE_NEW_PROMPT_PATH,
  type PromptMenuHandle,
} from "./prompt-menu";
import {
  findBangTrigger,
  findHashTrigger,
} from "./agent-prompt-triggers";
import { type MentionEntry } from "@thock/files/features/files/mention-files";
import { type CustomPromptEntry, type SlashCommandEntry } from "@thock/ipc";
import { useSelectedBot, type SelectedBot } from "@thock/agents/features/bots/selected-bot";
import { useChatStore } from "../../../features/chat/store";
import type { AttachmentRef } from "../../../features/chat/attachment-refs";
import { citeChat } from "../../../features/chat/handoff/cite-chat";
import type { HandoffTarget } from "../../../features/chat/handoff/targets";
import { openMcpSettings } from "@thock/mcp/features/mcp/labels";
import { requestAccess } from "@thock/ipc/grant";
import { joinPath } from "@thock/files/features/files/store";

export interface UseComposerPickersArgs {
  /** The composer field itself. */
  editableRef: RefObject<HTMLDivElement | null>;
  /** Popover anchor / outside-press root owned by the Composer wrapper. */
  wrapperRef: RefObject<HTMLDivElement | null>;
  workspacePath?: string;
  /** The conversation the field writes to: what is cited is attached there. */
  conversationKey?: string;
  value?: string;
  /** Last text the composer emitted upward (echo suppression). */
  lastEmittedRef: MutableRefObject<string>;
  emitChange: () => void;
  syncTags: () => void;
}

/**
 * The composer's picker bundle: trigger state and menu handles for each
 * picker (`@` mention, `/` slash, `#` bot, `!` prompt), the
 * priority-arbitrated `updateTriggers` pass, the select actions, and the
 * pinned-bot chip state.
 */
export interface ComposerPickers {
  mention: MentionTriggerState | null;
  setMention: Dispatch<SetStateAction<MentionTriggerState | null>>;
  mentionMenuRef: MutableRefObject<FileMentionMenuHandle | null>;
  slash: SlashTriggerState | null;
  setSlash: Dispatch<SetStateAction<SlashTriggerState | null>>;
  slashMenuRef: MutableRefObject<SlashCommandMenuHandle | null>;
  /** Re-derive the `/` trigger from the DOM; returns whether one is active. */
  updateSlashTrigger: () => boolean;
  bot: BotTriggerState | null;
  setBot: Dispatch<SetStateAction<BotTriggerState | null>>;
  botMenuRef: MutableRefObject<BotMenuHandle | null>;
  prompt: PromptTriggerState | null;
  setPrompt: Dispatch<SetStateAction<PromptTriggerState | null>>;
  promptMenuRef: MutableRefObject<PromptMenuHandle | null>;
  /** One detection pass per input, priority `/` > `@` > `#` > `!`. */
  updateTriggers: () => void;
  handleMentionSelect: (entry: MentionEntry) => void;
  /** A file or folder outside the project, by absolute path. */
  handlePathSelect: (path: string) => void;
  /** Go on typing `@query` in another folder (`@../`). */
  handleFolderEnter: (query: string) => void;
  /** Ask to read a folder outside the projects, then go on typing. */
  handleFolderAccess: (dir: string) => Promise<boolean>;
  /** An attachment cited again from the `@` picker. */
  handleReferenceSelect: (ref: AttachmentRef) => void;
  /** Another chat, attached and cited from the `@` picker. */
  handleChatSelect: (chat: HandoffTarget) => void;
  handleSlashSelect: (entry: SlashCommandEntry) => void;
  handleBotSelect: (entry: BotMenuEntry) => void;
  handlePromptSelect: (entry: CustomPromptEntry) => void;
  selectedBot: SelectedBot | null;
  clearSelectedBot: () => void;
}

/**
 * `@` mention / `/` slash / `#` bot / `!` prompt pickers for the composer:
 * trigger tracking, priority arbitration (one picker at a time), select
 * actions that rewrite the field, and the per-thread pinned-bot selection.
 * Returns everything the Composer renders (menus, pinned-bot chip) plus the
 * callbacks the editable field and input handle consume.
 */
export function useComposerPickers({
  editableRef,
  wrapperRef,
  workspacePath,
  conversationKey,
  value,
  lastEmittedRef,
  emitChange,
  syncTags,
}: UseComposerPickersArgs): ComposerPickers {
  // @-mention file picker: trigger tracking, caret anchoring, and workspace
  // lifecycle live in useMentionPicker; the menu + select action stay wired
  // here. The parent owns the wrapper ref (root div + popover anchor).
  const { mention, setMention, mentionMenuRef, updateMentionTrigger } =
    useMentionPicker({ editableRef, wrapperRef, workspacePath, value, lastEmittedRef });
  // `/` command picker: same trigger-tracking model as the mention picker.
  const { slash, setSlash, slashMenuRef, updateSlashTrigger } =
    useSlashPicker({ editableRef, wrapperRef, workspacePath, value, lastEmittedRef });

  // `#` bot picker and `!` prompt picker: same trigger-tracking model.
  const { bot, setBot, botMenuRef, updateBotTrigger } =
    useBotPicker({ editableRef, wrapperRef, workspacePath, value, lastEmittedRef });
  const { prompt, setPrompt, promptMenuRef, updatePromptTrigger } =
    usePromptPicker({ editableRef, wrapperRef, workspacePath, value, lastEmittedRef });

  const navigate = useNavigate();
  // The pinned bot is keyed per thread; draft tabs share a slot until the
  // engine stamps a native session id (see selected-bot.ts).
  const activeSessionId = useChatStore((s) => s.active?.sessionId ?? null);
  const {
    bot: selectedBot,
    select: selectBot,
    clear: clearSelectedBot,
  } = useSelectedBot(workspacePath ?? "", activeSessionId);

  // One detection pass per input, priority `/` > `@` > `#` > `!`
  // (desktop-cc-gui parity: a line-start slash owns the completion surface;
  // `@` inside a slash query must not open the file picker on top of it;
  // only one picker is active at a time).
  const updateTriggers = useCallback(() => {
    if (updateSlashTrigger()) {
      setMention(null);
      setBot(null);
      setPrompt(null);
      return;
    }
    // `@` outranks `#`/`!`; the mention hook's update returns void, so
    // pre-check with the same finder its picker uses.
    const el = editableRef.current;
    const caret = el ? getCaretOffset(el) : -1;
    if (
      el &&
      workspacePath &&
      caret >= 0 &&
      findMentionTrigger(extractText(el), caret)
    ) {
      updateMentionTrigger();
      setBot(null);
      setPrompt(null);
      return;
    }
    setMention(null);
    if (updateBotTrigger()) {
      setPrompt(null);
      return;
    }
    updatePromptTrigger();
  }, [
    updateSlashTrigger,
    updateMentionTrigger,
    updateBotTrigger,
    updatePromptTrigger,
    setMention,
    setBot,
    setPrompt,
    workspacePath,
    editableRef,
  ]);

  /** Put `token` in place of the active `@query` trigger, caret after it. */
  const replaceMention = useCallback(
    (token: string) => {
      const el = editableRef.current;
      if (!el) return;
      const caret = getCaretOffset(el);
      const text = extractText(el);
      // Recompute the trigger at select time — the caret may have moved
      // since the menu last sampled it.
      const trigger = caret >= 0 ? findMentionTrigger(text, caret) : null;
      el.focus();
      if (!trigger) {
        insertTextAtCaret(el, token);
      } else {
        const next =
          text.slice(0, trigger.start) +
          token +
          text.slice(trigger.start + 1 + trigger.query.length);
        setEditableContent(el, next);
        setCaretOffset(el, trigger.start + token.length);
      }
      emitChange();
      syncTags();
    },
    [emitChange, syncTags, editableRef],
  );
  /** Replace the active `@query` trigger with a reference (+ trailing space)
   *  and render it as a chip. */
  const insertMention = useCallback(
    (reference: string) => {
      setMention(null);
      replaceMention(`${reference} `);
    },
    [setMention, replaceMention],
  );
  const handlePathSelect = useCallback((path: string) => insertMention(mentionToken(path)), [insertMention]);
  const handleFolderEnter = useCallback(
    (query: string) => {
      replaceMention(`@${query}`);
      updateMentionTrigger();
    },
    [replaceMention, updateMentionTrigger],
  );
  const handleFolderAccess = useCallback(
    async (dir: string) => {
      const field = editableRef.current;
      const caret = field ? getCaretOffset(field) : -1;
      const allowed = await requestAccess(dir);
      // The dialog took the focus and gives it back once it is gone.
      await new Promise((done) => setTimeout(done));
      const el = editableRef.current;
      if (el && caret >= 0) {
        el.focus();
        setCaretOffset(el, caret);
        updateMentionTrigger();
      }
      return allowed;
    },
    [editableRef, updateMentionTrigger],
  );
  const handleMentionSelect = useCallback(
    (entry: MentionEntry) => {
      if (workspacePath) insertMention(mentionToken(joinPath(workspacePath, entry.rel)));
    },
    [workspacePath, insertMention],
  );
  const handleReferenceSelect = useCallback((ref: AttachmentRef) => insertMention(ref.token), [insertMention]);
  const handleChatSelect = useCallback(
    (chat: HandoffTarget) => {
      if (conversationKey) insertMention(citeChat(conversationKey, chat));
    },
    [conversationKey, insertMention],
  );
  /** Replace the active `/query` trigger with the picked command
   *  (+ trailing space). Plain text, no chip: the CLI expands `/name args`
   *  itself when the prompt is sent. The `/mcp` app command acts on the
   *  click instead — it opens the MCP page, not a prompt. */
  const handleSlashSelect = useCallback(
    (entry: SlashCommandEntry) => {
      if (entry.kind === "app" && entry.name === "mcp") {
        setSlash(null);
        editableRef.current?.focus();
        openMcpSettings();
        return;
      }
      const el = editableRef.current;
      if (!el) return;
      setSlash(null);
      const token = `/${entry.name} `;
      const caret = getCaretOffset(el);
      const text = extractText(el);
      // Recompute the trigger at select time — the caret may have moved
      // since the menu last sampled it.
      const trigger = caret >= 0 ? findSlashTrigger(text, caret) : null;
      el.focus();
      if (!trigger) {
        insertTextAtCaret(el, token);
      } else {
        const next =
          text.slice(0, trigger.start) +
          token +
          text.slice(trigger.start + 1 + trigger.query.length);
        setEditableContent(el, next);
        setCaretOffset(el, trigger.start + token.length);
      }
      emitChange();
      syncTags();
    },
    [emitChange, syncTags, setSlash, editableRef],
  );
  /** Pin the picked bot to this thread and strip the `#query` trigger
   *  from the field (the bot rides the message as a role block on send,
   *  not as text). The create row jumps to the settings page instead. */
  const handleBotSelect = useCallback(
    (entry: BotMenuEntry) => {
      setBot(null);
      if (entry.kind === "create") {
        navigate("/settings?page=agents");
        return;
      }
      const el = editableRef.current;
      if (!el) return;
      selectBot(toSelectedBot(entry));
      const caret = getCaretOffset(el);
      const text = extractText(el);
      // Recompute the trigger at select time — the caret may have moved
      // since the menu last sampled it.
      const trigger = caret >= 0 ? findHashTrigger(text, caret) : null;
      el.focus();
      if (trigger) {
        const next =
          text.slice(0, trigger.start) +
          text.slice(trigger.start + 1 + trigger.query.length);
        setEditableContent(el, next);
        setCaretOffset(el, trigger.start);
      }
      emitChange();
      syncTags();
    },
    [emitChange, syncTags, setBot, selectBot, navigate, editableRef],
  );
  /** Replace the active `!query` trigger with the picked prompt's content,
   *  caret to the end of the inserted text. The create row jumps to the
   *  settings page instead. */
  const handlePromptSelect = useCallback(
    (entry: CustomPromptEntry) => {
      setPrompt(null);
      if (entry.path === CREATE_NEW_PROMPT_PATH) {
        navigate("/settings?page=prompts");
        return;
      }
      const el = editableRef.current;
      if (!el) return;
      const caret = getCaretOffset(el);
      const text = extractText(el);
      // Recompute the trigger at select time — the caret may have moved
      // since the menu last sampled it.
      const trigger = caret >= 0 ? findBangTrigger(text, caret) : null;
      el.focus();
      if (!trigger) {
        insertTextAtCaret(el, entry.content);
      } else {
        const next =
          text.slice(0, trigger.start) +
          entry.content +
          text.slice(trigger.start + 1 + trigger.query.length);
        setEditableContent(el, next);
        setCaretOffset(el, trigger.start + entry.content.length);
      }
      emitChange();
      syncTags();
    },
    [emitChange, syncTags, setPrompt, navigate, editableRef],
  );

  return {
    // Picker trigger state + close setters + menu refs.
    mention,
    setMention,
    mentionMenuRef,
    slash,
    setSlash,
    slashMenuRef,
    updateSlashTrigger,
    bot,
    setBot,
    botMenuRef,
    prompt,
    setPrompt,
    promptMenuRef,
    // Priority-arbitrated trigger pass for the editable field.
    updateTriggers,
    // Menu select actions.
    handleMentionSelect,
    handlePathSelect,
    handleFolderEnter,
    handleFolderAccess,
    handleReferenceSelect,
    handleChatSelect,
    handleSlashSelect,
    handleBotSelect,
    handlePromptSelect,
    // Pinned-bot chip state.
    selectedBot,
    clearSelectedBot,
  };
}
