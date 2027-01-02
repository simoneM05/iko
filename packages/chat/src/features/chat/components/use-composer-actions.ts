import { useCallback, useEffect } from "react";
import { useTranslation } from "react-i18next";
import { useShallow } from "zustand/react/shallow";
import type { ComposerInputHandle } from "../../../components/application/ai-chat/ai-chat-composer";
import { pickDirectories, pickFiles } from "@thock/ipc/platform";
import { useChatStore, sessionKey as toSessionKey, type ActiveSession, type SendWhileRunning } from "../store";
import { matchAppCommand, matchCompact, matchSideQuestion } from "../../../components/application/ai-chat/app-commands";
import { askSideQuestion, nothingToAskAbout, reopenSideQuestions } from "../side-question";
import { compactRefusal } from "../compaction";
import { useSplitStore } from "../split/store";
import { openPanelPage } from "@thock/workbench/panel-page";
import { moveDraft, sendInNewWorktree } from "../new-worktree";
import { recordPrompt } from "../prompt-history";
import { composePrompt, historyText, mentionToken, sentWith, type AttachmentRef } from "../attachment-refs";
import { forgetCitedChats } from "../handoff/cited-chat";
import type { PastedText } from "../pasted-text";
import { IMAGE_EXTENSIONS } from "./use-composer-images";

const NO_REFS: readonly AttachmentRef[] = [];

/** Composer submit/draft/attach/stop handlers plus the pending-@mention
 * bridge, so ChatConversation stays a composition layer. */
export function useComposerActions({
  active,
  sessionKey,
  streaming,
  images,
  texts,
  refs = NO_REFS,
  clearImages,
  importImageFiles,
  addFiles,
  supportsImages,
  composerInputRef,
  followText,
}: {
  active: ActiveSession | null;
  sessionKey: string;
  streaming: boolean;
  images: string[];
  texts: readonly PastedText[];
  /** Everything attached, named. */
  refs?: readonly AttachmentRef[];
  clearImages: () => void;
  importImageFiles: (paths: string[], supported: boolean) => void;
  /** Attach files and folders by path. */
  addFiles?: (paths: string[]) => void;
  supportsImages: boolean;
  composerInputRef: React.RefObject<ComposerInputHandle | null>;
  /** Attachments follow the text that cites them. */
  followText?: (before: string, after: string) => void;
}) {
  const { t } = useTranslation();
  const pendingMention = useChatStore((s) => s.pendingMention);
  const {
    setDraft,
    clearPendingMention,
    send,
    queueMessage,
    interrupt,
    startNewChat,
    compactContext,
    showSessionError,
  } = useChatStore(
    useShallow((s) => ({
      setDraft: s.setDraft,
      clearPendingMention: s.clearPendingMention,
      send: s.send,
      queueMessage: s.queueMessage,
      interrupt: s.interrupt,
      startNewChat: s.startNewChat,
      compactContext: s.compactContext,
      showSessionError: s.showSessionError,
    })),
  );

  const submit = useCallback(
    (value: string, sendAt?: number, how?: SendWhileRunning) => {
      const attached = sentWith(value, refs).length > 0;
      if (!active || (!value.trim() && !attached)) return;
      // Never in the queue, whatever is attached: it is no message.
      const aside = matchSideQuestion(value, active.workspacePath);
      if (aside !== null) {
        if (nothingToAskAbout(active)) {
          showSessionError(sessionKey, t("chat.btw.empty"));
          return;
        }
        recordPrompt(value);
        setDraft(sessionKey, "");
        forgetCitedChats(sessionKey);
        if (!aside.trim()) {
          reopenSideQuestions(active);
          return;
        }
        // Its texts leave with it; files and images stay, for the next message.
        const { composerAttachments, setComposerAttachments } = useChatStore.getState();
        const written = composerAttachments[sessionKey];
        if (written?.texts?.length) setComposerAttachments(sessionKey, { ...written, texts: [] });
        void askSideQuestion(active, aside.trim(), refs, texts);
        return;
      }
      const keep = matchCompact(value, active.workspacePath);
      if (keep !== null) {
        const later = streaming || sendAt !== undefined;
        const refusal = compactRefusal(useChatStore.getState().engines, active, keep, { attached, later });
        if (refusal) {
          // It stays in the composer, under the reason.
          showSessionError(sessionKey, t(refusal));
          return;
        }
        // In the queue it stays what it is: the store runs it in its turn.
        if (!later) {
          recordPrompt(value);
          setDraft(sessionKey, "");
          forgetCitedChats(sessionKey);
          void compactContext(sessionKey, { keep });
          return;
        }
      }
      const appCommand =
        attached || sendAt !== undefined
          ? null
          : matchAppCommand(value, active.workspacePath);
      if (appCommand === "new") {
        startNewChat(active.workspacePath, undefined, () => {
          recordPrompt(value);
          setDraft(sessionKey, "");
          clearImages();
        });
        return;
      }
      if (appCommand === "clear") {
        recordPrompt(value);
        setDraft(sessionKey, "");
        forgetCitedChats(sessionKey);
        useSplitStore.getState().clearChat(active);
        return;
      }
      const leave = () => {
        recordPrompt(historyText(value, refs));
        setDraft(sessionKey, "");
        clearImages();
      };
      const lead = texts.some((text) => text.summary) ? t("chat.freshStart.lead") : undefined;
      const message = composePrompt(value, refs, texts, lead);
      const inNewWorktree = appCommand === null && sendInNewWorktree(active, value, t, (there) => {
        // What was written since stays in the field, there.
        const { drafts } = useChatStore.getState();
        if ((drafts[sessionKey] ?? "").trim() === value.trim()) leave();
        moveDraft(active, there.workspacePath);
        if (sendAt !== undefined) queueMessage(message, images, there, sendAt, how);
        else void send(message, images, undefined, there);
      });
      if (inNewWorktree) return;
      leave();
      if (appCommand === "mcp") {
        openPanelPage("mcp", active.engine);
        return;
      }
      // A turn is in flight: park the message in the session's queue; the
      // store drains it FIFO when the turn ends.
      if (streaming || sendAt !== undefined) {
        queueMessage(message, images, active, sendAt, how);
        return;
      }
      void send(message, images, undefined, active);
    },
    [active, images, texts, refs, t, streaming, sessionKey, setDraft, clearImages, send, queueMessage, startNewChat, compactContext, showSessionError],
  );

  // The file tree "+" pendingMention is a global signal: in split view only
  // the focused column (the cell holding the global active session) may
  // consume it, otherwise every cell's input would insert a copy.
  const activeSessionKey = useChatStore((s) =>
    s.active ? toSessionKey(s.active.engine, s.active.sessionId, s.active.workspacePath) : "",
  );

  // File-tree "+" asks the composer to insert an @path mention at the caret.
  useEffect(() => {
    if (!pendingMention) return;
    if (activeSessionKey !== sessionKey) return;
    clearPendingMention();
    const input = composerInputRef.current;
    if (!input) return;
    input.focus();
    input.insertText(`${mentionToken(pendingMention.path)} `);
  }, [
    pendingMention,
    activeSessionKey,
    sessionKey,
    clearPendingMention,
    composerInputRef,
  ]);

  const handleDraftChange = useCallback(
    (v: string) => {
      const before = useChatStore.getState().drafts[sessionKey] ?? "";
      setDraft(sessionKey, v);
      followText?.(before, v);
    },
    [sessionKey, setDraft, followText],
  );

  // Shared partition for the file picker, OS drops, and clipboard file
  // pastes: images flow through the sandboxed image pipeline; every other file
  // is attached by its path and cited with an @mention, so its content stays
  // live instead of a frozen sandbox copy.
  const routeIncomingPaths = useCallback(
    (paths: string[]) => {
      if (paths.length === 0) return;
      const imagePaths: string[] = [];
      const filePaths: string[] = [];
      for (const path of paths) {
        const ext = path.split(".").pop()?.toLowerCase() ?? "";
        (IMAGE_EXTENSIONS.includes(ext) ? imagePaths : filePaths).push(path);
      }
      if (filePaths.length > 0) {
        composerInputRef.current?.focus();
        addFiles?.(filePaths);
      }
      if (imagePaths.length > 0) importImageFiles(imagePaths, supportsImages);
    },
    [composerInputRef, importImageFiles, addFiles, supportsImages],
  );

  // "Add → Files": native multi-picker.
  const handleAddAttachments = useCallback(() => {
    void (async () => {
      const picked = await pickFiles(t("chat.addFiles"));
      routeIncomingPaths(picked);
    })();
  }, [t, routeIncomingPaths]);

  // "Add → Folders": always by path, even one whose name ends like an image.
  const handleAddFolders = useCallback(() => {
    void (async () => {
      const picked = await pickDirectories(t("chat.addFolders"));
      if (picked.length === 0) return;
      composerInputRef.current?.focus();
      addFiles?.(picked);
    })();
  }, [t, addFiles, composerInputRef]);

  const handleStop = useCallback(() => void interrupt(active), [interrupt, active]);
  const handlePickSkills = useCallback(
    () => composerInputRef.current?.openSlashPicker(),
    [composerInputRef],
  );

  return {
    submit,
    handleDraftChange,
    handleAddAttachments,
    handleAddFolders,
    /** OS file drop onto the composer (absolute native paths). */
    handleDroppedPaths: routeIncomingPaths,
    handleStop,
    handlePickSkills,
  };
}
