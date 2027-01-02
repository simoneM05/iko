"use client";

import { PlainButton } from "@thock/ui/components/base/buttons/plain-button";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useLayoutEffect,
  type MutableRefObject,
  type ReactNode,
} from "react";
import { useNavigate } from "react-router-dom";
import { Icon } from "@thock/ui/kit/primitives";
import { useTranslation } from "react-i18next";
import Globe from "@thock/ui/icons/globe";
import Coins from "@thock/ui/icons/coins";
import { Dropdown, DropdownTrigger } from "@thock/ui/components/base/dropdown/dropdown";
import { GlassPopover } from "@thock/ui/components/base/dropdown/glass-menu";
import { ContextMeter, type ContextSegment } from "./context-meter";
import { Tooltip, TooltipContent, TooltipTrigger } from "@thock/ui/components/base/tooltip/tooltip";
import {
  BranchMenu,
  type BranchMenuItem,
} from "./branch-menu";
import { ComposerResizeHandle } from "./composer-resize-handle";
import { ComposerEditable } from "./composer-editable";
import { ComposerUndo } from "./composer-undo";
import { ComposerToolbar } from "./composer-toolbar";
import { ComposerPickerMenus } from "./composer-picker-menus";
import type { ComposerReference } from "./file-mention-menu";
import { SelectedBotChip } from "./composer-bot-chip";
import { useComposerPickers } from "./use-composer-pickers";
import { useComposerInputHandle } from "./use-composer-input-handle";
import { useResizableComposer } from "./use-resizable-composer";
import { getProxyQuickToggleAction, type ProxyQuickToggleState } from "./proxy-toggle";
import {
  FILE_TAG_CLASS,
  extractText,
  getCaretOffset,
  renderFileTags,
  setCaretOffset,
  setEditableContent,
  setReferences,
} from "./file-tags";
import { ipc } from "@thock/ipc";
import { listenSettingsChanged } from "@thock/ipc/events";
import { useTauriEvent } from "@thock/ipc/hooks/use-tauri-event";
import { ASSUMED_CONTEXT_WINDOW } from "../../../features/chat/usage";
import { CostBadge, CostLines, useConversationCost } from "./conversation-cost";
import { LimitsMenu } from "./limits-menu";
import { TRAY_BUTTON } from "./tray-styles";
import type { SendWhileRunning } from "../../../features/chat/store";
import type { AutoCompactSettings } from "../../../features/chat/auto-compact-context";
import {
  usePromptCompletion,
  usePromptHistoryNav,
} from "./use-prompt-history";
import { cx } from "@thock/ui/utils/cx";

/**
 * Board UI → "ai_chat" composer + status bar, adapted to live data. The pill
 * keeps the template visual (add menu, model menu, send control); the field
 * is a textarea so Shift+Enter inserts a newline; while a turn streams the
 * send button becomes a stop control. The status bar renders real branch /
 * workspace / token usage.
 */

/** Imperative handle on the composer's editable field. */
export interface ComposerInputHandle {
  focus: () => void;
  /** Insert plain text at the caret; `@/abs/path` mentions render as chips. */
  insertText: (text: string) => void;
  /** Cite attachments at the caret; false when the field is not on screen. */
  insertReferences: (tokens: string[]) => boolean;
  /** Type `@` at the caret and open its picker. */
  openMentionPicker: () => void;
  /** Focus the field and open the `/` picker, appending a line-start `/`
   *  when the caret is not already inside a slash trigger. */
  openSlashPicker: () => void;
}

export interface ComposerProps {
  className?: string;
  /** Conversation being written in: each has its own undo history. */
  conversationKey?: string;
  /** Controlled field value. */
  value?: string;
  onValueChange?: (value: string) => void;
  /** Fires on the send button and on the configured send gesture (sendShortcut). */
  onSubmit?: (value: string) => void;
  /** Send gesture: "enter" = Enter sends, Shift+Enter newline (default);
   *  "cmdEnter" = ⌘/Ctrl+Enter sends, plain Enter newline. */
  sendShortcut?: "enter" | "cmdEnter";
  /** Fires on the stop button while streaming. */
  onStop?: () => void;
  /** A turn is in flight: send becomes stop. */
  streaming?: boolean;
  /** Greys out send. */
  disabled?: boolean;
  /** Why send is inert ("prerequisite not met"). Carried to the send control as
   *  a tooltip + `aria-disabled` instead of a bare grey button: a native
   *  `disabled` receives neither hover nor focus, so the reason could never be
   *  read (same rule as the auto-compact switch in context-meter). */
  disabledReason?: string;
  /** Slot for the add-attachment menu (template AddMenu). */
  addMenu?: ReactNode;
  /** Slot for the CLI + model switcher (CliMenu). */
  cliMenu?: ReactNode;
  /** The field itself, for focus management and mention insertion. */
  inputRef?: MutableRefObject<ComposerInputHandle | null>;
  /** Clipboard images pasted into the field; absent = paste stays text-only. */
  onPasteImages?: (files: File[]) => void;
  /** Clipboard files resolved to paths (native clipboard read): routed like
   *  a drop. Absent = pasted files stay ignored. */
  onPastePaths?: (paths: string[]) => void;
  /** A long paste: true when the host keeps it beside the field. */
  onPasteText?: (text: string) => boolean;
  /** What is attached: cited in the text as chips, offered first by `@`. */
  references?: readonly ComposerReference[];
  /** The pile of attachments, on the left of the text. */
  pile?: ReactNode;
  /** What the message takes from another chat, above the text. */
  chips?: ReactNode;
  /** A chip was clicked. */
  onReferenceOpen?: (token: string, chip: HTMLElement) => void;
  /** The attachment pointed at in the text or in the `@` picker. */
  onReferenceHover?: (token: string | null) => void;
  /** Send later instead of now, worded with its time; beside the send button. */
  sendLater?: { label: string; onSend: (value: string) => void };
  /** While the agent works: the ways to send what is written. */
  whileRunning?: { steers: boolean; onSend: (value: string, how: SendWhileRunning) => void };
  /** Active workspace root: enables the `@` file-mention picker. */
  workspacePath?: string;
  /** Active session's engine. The `/` picker only lists engine-advertised
   *  (`kind: "cli"`) rows for the engine that reported them. */
  engine?: string;
  /** Overrides the input's placeholder. Set when the send gesture is blocked by
   *  a missing prerequisite, so the field stops advertising an Enter that is
   *  swallowed in that state. */
  placeholder?: string;
}

/** Survives a composer that unmounts: a tab closed beside, a question answered. */
const undoHistory = new ComposerUndo();

const NO_REFERENCES: readonly ComposerReference[] = [];

export function Composer({
  className,
  conversationKey = "",
  value,
  onValueChange,
  onSubmit,
  sendShortcut = "enter",
  onStop,
  streaming = false,
  disabled = false,
  disabledReason,
  addMenu,
  cliMenu,
  inputRef,
  onPasteImages,
  onPastePaths,
  onPasteText,
  references = NO_REFERENCES,
  pile,
  chips,
  onReferenceOpen,
  onReferenceHover,
  sendLater,
  whileRunning,
  workspacePath,
  engine,
  placeholder,
}: ComposerProps = {}) {
  const editableRef = useRef<HTMLDivElement>(null);
  // Track active IME composition synchronously; ComposerEditable also checks
  // keyCode 229 for WebKit's candidate-confirming Enter after compositionend.
  const isComposingRef = useRef(false);
  // Reactive mirror of isComposingRef: gates the ghost completion so IME
  // candidates never produce a suggestion.
  const [isComposing, setIsComposing] = useState(false);

  // Top-edge drag resize (desktop-cc-gui parity): the handle fixes the field
  // at an explicit height; without a manual size the field keeps auto-growing.
  const { isResizing, isCollapsed, manualHeightPx, getHandleProps, nudge } =
    useResizableComposer({ editableRef });

  // Before the effects that build the field's content.
  useLayoutEffect(() => {
    if (editableRef.current) setReferences(editableRef.current, references);
  }, [references, isCollapsed]);

  /** Last text we emitted upward; the value-sync effect skips our own echoes. */
  const lastEmittedRef = useRef("");

  const conversation = useRef(conversationKey);
  const shownValue = useRef(value);
  shownValue.current = value;
  useLayoutEffect(() => {
    conversation.current = conversationKey;
    undoHistory.show(conversationKey, shownValue.current ?? "");
  }, [conversationKey]);

  const emitChange = useCallback(() => {
    const el = editableRef.current;
    if (!el) return;
    // Keep the DOM truly empty when the text is, so the :empty placeholder
    // shows (browsers like to leave a stray <br> behind).
    const text = extractText(el);
    if (text === "" && el.innerHTML !== "") el.innerHTML = "";
    lastEmittedRef.current = text;
    // Never half a composed character; compositionend comes here again.
    if (!isComposingRef.current) undoHistory.edit(conversation.current, text, getCaretOffset(el));
    onValueChange?.(text);
  }, [onValueChange]);

  const syncTags = useCallback(() => {
    const el = editableRef.current;
    if (el && !isComposingRef.current) renderFileTags(el);
  }, []);

  // `@` mention / `/` slash / `#` bot / `!` prompt pickers: trigger
  // tracking, priority arbitration, and select actions live in
  // useComposerPickers. The parent owns the wrapper ref (root div + popover
  // anchor).
  const wrapperRef = useRef<HTMLDivElement>(null);
  const pickers = useComposerPickers({
    editableRef,
    wrapperRef,
    workspacePath,
    conversationKey,
    value,
    lastEmittedRef,
    emitChange,
    syncTags,
  });
  const {
    mention,
    slash,
    bot,
    prompt,
    mentionMenuRef,
    slashMenuRef,
    botMenuRef,
    promptMenuRef,
    updateSlashTrigger,
    updateTriggers,
    selectedBot,
    clearSelectedBot,
  } = pickers;

  // Ghost-text completion from prompt history (desktop-cc-gui parity):
  // suffix is painted via data-completion-suffix and accepted with Tab.
  const completion = usePromptCompletion(isComposing ? "" : (value ?? ""));

  // Replace the field's content programmatically: rebuild DOM from text and
  // put the caret at its end. Shared by the external-value sync (draft
  // restore) and by history recall / Tab accept below.
  const replaceEditableText = useCallback((text: string) => {
    const el = editableRef.current;
    if (!el) return;
    setEditableContent(el, text);
    setCaretOffset(el, text.length);
  }, []);

  // Replace the field's content and emit upward (history recall, Tab accept).
  const setEditableText = useCallback(
    (text: string) => {
      replaceEditableText(text);
      emitChange();
      syncTags();
    },
    [replaceEditableText, emitChange, syncTags],
  );

  const travel = useCallback(
    (direction: "undo" | "redo") => {
      const el = editableRef.current;
      const step = el && undoHistory[direction](conversation.current);
      if (!el || !step) return;
      setEditableContent(el, step.text);
      setCaretOffset(el, step.caret);
      emitChange();
      syncTags();
      updateTriggers();
    },
    [emitChange, syncTags, updateTriggers],
  );
  // The menus of the system ask for the same two through the browser.
  useEffect(() => {
    const el = editableRef.current;
    if (!el) return;
    const onBeforeInput = (event: InputEvent) => {
      if (event.inputType !== "historyUndo" && event.inputType !== "historyRedo") return;
      event.preventDefault();
      travel(event.inputType === "historyUndo" ? "undo" : "redo");
    };
    el.addEventListener("beforeinput", onBeforeInput);
    return () => el.removeEventListener("beforeinput", onBeforeInput);
  }, [travel, isCollapsed]);

  // ArrowUp/ArrowDown recall of previously submitted prompts.
  const {
    handleKeyDown: handleHistoryKeyDown,
    resetNavigation: resetHistoryNavigation,
  } = usePromptHistoryNav({
    editableRef,
    setText: setEditableText,
  });

  // External value changes (draft restore on tab switch, clear on submit,
  // the plugin center's "Create plugin" prefilled command): the effect below rebuilds the DOM from text;
  // the mention picker resets itself on the same signal (see useMentionPicker).
  // Own emissions are already in the DOM and skip both paths through
  // lastEmittedRef.
  //
  // We must place the caret ourselves: once the DOM is rebuilt the browser's
  // insertion point is gone, and a later focus() (e.g. the creator flow's
  // focusComposerWhenVisible) would put the caret at the start of the content.
  // Landing at the end of the text lets the user keep typing their request.
  useEffect(() => {
    const v = value ?? "";
    const el = editableRef.current;
    // Opened again after being collapsed, the field is new and empty.
    const blank = v !== "" && el !== null && el.childNodes.length === 0;
    if (v === lastEmittedRef.current && !blank) return;
    lastEmittedRef.current = v;
    undoHistory.show(conversationKey, v);
    replaceEditableText(v);
  }, [value, conversationKey, isCollapsed, replaceEditableText]);

  // An attachment that comes or goes turns its references into chips or back
  // into text. Its name may already be in the field: the store sets both.
  useEffect(() => syncTags(), [references, syncTags]);

  // Expose the field handle (focus + mention insertion from the file tree).
  useComposerInputHandle({
    inputRef,
    editableRef,
    emitChange,
    syncTags,
    updateSlashTrigger,
    updateTriggers,
  });

  // Chips are raw DOM, not React: one listener on the field serves them all.
  useEffect(() => {
    const el = editableRef.current;
    if (!el) return;
    const chipOf = (event: Event) => (event.target as HTMLElement).closest?.<HTMLElement>(`.${FILE_TAG_CLASS}`) ?? null;
    const tokenOf = (chip: HTMLElement | null) => chip?.getAttribute("data-mention") ?? null;
    const onClick = (event: MouseEvent) => {
      const chip = chipOf(event);
      const token = tokenOf(chip);
      if (!chip || token === null) return;
      event.preventDefault();
      onReferenceOpen?.(token, chip);
    };
    const onOver = (event: MouseEvent) => onReferenceHover?.(tokenOf(chipOf(event)));
    const onLeave = () => onReferenceHover?.(null);
    el.addEventListener("click", onClick);
    el.addEventListener("mouseover", onOver);
    el.addEventListener("mouseleave", onLeave);
    return () => {
      el.removeEventListener("click", onClick);
      el.removeEventListener("mouseover", onOver);
      el.removeEventListener("mouseleave", onLeave);
    };
  }, [onReferenceOpen, onReferenceHover, isCollapsed]);
  const hoverReference = useCallback(
    (ref: ComposerReference | null) => onReferenceHover?.(ref?.token ?? null),
    [onReferenceHover],
  );

  return (
    <div
      ref={wrapperRef}
      data-composer
      className={cx(
        // The white field inside the tray (ConversationFooter, .k-tray): the
        // tray carries the shadow (docs/ui-ux-spec.md §2.5).
        "relative flex w-full flex-col",
        isCollapsed ? "h-2" : "k-tray-field gap-2 pt-3 pr-2 pb-2 pl-2",
        className,
      )}
    >
      <ComposerResizeHandle
        getHandleProps={getHandleProps}
        nudge={nudge}
        isResizing={isResizing}
        isCollapsed={isCollapsed}
      />
      <ComposerPickerMenus
        isCollapsed={isCollapsed}
        workspacePath={workspacePath}
        conversationKey={conversationKey}
        engine={engine}
        pickers={pickers}
        references={references}
        onReferenceHover={hoverReference}
      />

      {/* Pinned-bot chip above the input, styled after the attachment
          chips (ConversationFooter); × clears the selection. */}
      {!isCollapsed && selectedBot && (
        <SelectedBotChip bot={selectedBot} onClear={clearSelectedBot} />
      )}

      {!isCollapsed && chips}

      {!isCollapsed && (
        <div className="flex min-w-0 items-start">
        {pile}
        <ComposerEditable
          editableRef={editableRef}
          sendShortcut={sendShortcut}
          onStop={streaming ? onStop : undefined}
          mentionOpen={mention != null}
          slashOpen={slash != null}
          botOpen={bot != null}
          promptOpen={prompt != null}
          completionSuffix={completion.suffix}
          acceptCompletion={completion.accept}
          setEditableText={setEditableText}
          onTravel={travel}
          handleHistoryKeyDown={handleHistoryKeyDown}
          resetHistoryNavigation={resetHistoryNavigation}
          mentionMenuRef={mentionMenuRef}
          slashMenuRef={slashMenuRef}
          botMenuRef={botMenuRef}
          promptMenuRef={promptMenuRef}
          isComposingRef={isComposingRef}
          setIsComposing={setIsComposing}
          emitChange={emitChange}
          syncTags={syncTags}
          updateTriggers={updateTriggers}
          disabled={disabled}
          onSubmit={onSubmit}
          onPasteImages={onPasteImages}
          onPastePaths={onPastePaths}
          onPasteText={onPasteText}
          manualHeightPx={manualHeightPx}
          placeholder={placeholder}
        />
        </div>
      )}

      {!isCollapsed && (
        <ComposerToolbar
          addMenu={addMenu}
          onCite={references.length > 0 && workspacePath && inputRef ? () => inputRef.current?.openMentionPicker() : undefined}
          cliMenu={cliMenu}
          streaming={streaming}
          disabled={disabled}
          disabledReason={disabledReason}
          onStop={onStop}
          onSend={() => onSubmit?.(value ?? "")}
          whileRunning={whileRunning && { steers: whileRunning.steers, onSend: (how) => whileRunning.onSend(value ?? "", how) }}
          sendLater={sendLater && { label: sendLater.label, onSend: () => sendLater.onSend(value ?? "") }}
        />
      )}
    </div>
  );
}

/* -------------------------------------------------------------- status bar */

/**
 * One-click network-proxy switch for the composer footer: the glyph carries
 * the state (dim = off, green = on) and the click persists `systemProxyEnabled`
 * through the same read-modify-write funnel the settings page uses, so the two
 * surfaces can never clobber each other.
 *
 * When off without a usable proxy URL, clicking the visible glyph opens the
 * proxy settings instead of attempting an invalid enable operation.
 */
function ProxyQuickToggle() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [state, setState] = useState<ProxyQuickToggleState | null>(null);
  const [busy, setBusy] = useState(false);

  const read = useCallback(() => {
    void ipc
      .getAppSettings()
      .then((s) =>
        setState({ enabled: s.systemProxyEnabled ?? false, url: s.systemProxyUrl ?? null }),
      )
      .catch(() => {});
  }, []);

  useEffect(() => read(), [read]);
  // The settings page (desktop or phone) writes the same field.
  useTauriEvent(() => listenSettingsChanged(read));

  const toggle = useCallback(async () => {
    if (busy || !state) return;
    if (getProxyQuickToggleAction(state) === "settings") {
      navigate("/settings?page=proxy");
      return;
    }
    setBusy(true);
    try {
      const latest = await ipc.getAppSettings();
      const next = !(latest.systemProxyEnabled ?? false);
      await ipc.updateAppSettings({ ...latest, systemProxyEnabled: next });
      setState({ enabled: next, url: latest.systemProxyUrl ?? null });
    } catch {
      // Persist failed: keep the old glyph, the settings page is where the
      // reason is shown.
    } finally {
      setBusy(false);
    }
  }, [busy, navigate, state]);

  // A proxy that is off is not news: the row shows it only while it is on
  // (#110 left only the essential row); Settings › Proxy turns it on.
  if (!state?.enabled) return null;
  return (
    <Tooltip>
      <TooltipTrigger>
      <PlainButton
        aria-label={t("chat.proxyOn")}
        aria-pressed
        disabled={busy}
        onClick={() => void toggle()}
        className={cx(TRAY_BUTTON, "text-notification-success-foreground hover:text-notification-success-foreground")}
      >
        <Globe className="size-4 shrink-0" aria-hidden />
      </PlainButton>
      </TooltipTrigger>
      <TooltipContent>{t("chat.proxyTipOn")}</TooltipContent>
    </Tooltip>
  );
}

export function StatusBar({
  branch,
  branches,
  branchRepoName,
  onBranchSelect,
  onBranchCreate,
  place,
  work,
  permissionMenu,
  singleUse,
  effortMenu,
  usagePct,
  contextMax,
  contextSegments,
  onCompactContext,
  onRefreshUsage,
  compacting,
  refreshing,
  canCompact,
  compactUnsupported,
  autoCompact,
  autoCompactDisabled,
  onAutoCompactEnabledChange,
  onAutoCompactThresholdChange,
  onManageContext,
  onFreshStart,
  engine,
  model,
  sessionId,
}: {
  branch?: string;
  branches?: BranchMenuItem[];
  branchRepoName?: string;
  onBranchSelect?: (name: string) => void;
  onBranchCreate?: (name: string) => void;
  /** The copy a chat works in, instead of the branches to choose from. */
  place?: ReactNode;
  /** What its work has come to (WorkTray). */
  work?: ReactNode;
  /** Slot for the permission-mode picker (PermissionMenu). */
  permissionMenu?: ReactNode;
  /** Slot for the single-use choice (SingleUseButton). */
  singleUse?: ReactNode;
  /** Slot for the effort of the model (EffortMenu). */
  effortMenu?: ReactNode;
  usagePct?: number;
  contextMax?: number;
  contextSegments?: ContextSegment[];
  onCompactContext?: () => void;
  onRefreshUsage?: () => void;
  compacting?: boolean;
  refreshing?: boolean;
  canCompact?: boolean;
  /** This agent cannot sum up a chat. */
  compactUnsupported?: boolean;
  autoCompact?: AutoCompactSettings;
  /** No active session: keep the controls visible but inert. */
  autoCompactDisabled?: boolean;
  onAutoCompactEnabledChange?: (enabled: boolean) => void;
  onAutoCompactThresholdChange?: (threshold: number) => void;
  /** Context map and fresh start: see ContextMeter. */
  onManageContext?: () => void;
  onFreshStart?: () => void;
  /** Engine of the conversation in this cell: picks its plan limits. */
  engine?: string;
  /** Its model: some plans reserve a week to one model. */
  model?: string;
  /** Its native session id (null for a draft): picks its cost. */
  sessionId?: string | null;
}) {
  const { t } = useTranslation();
  const [costOpen, setCostOpen] = useState(false);
  const costInfo = useConversationCost({ engine, sessionId });
  // The conversation's cost shows once it has a turn (#113), except when it
  // is paid by a subscription: an "equivalent" price is not money spent.
  const showCost = costInfo.value !== null && costInfo.headline !== "equivalent";
  return (
    <div data-status-row className="flex h-[34px] w-full items-center justify-between gap-2 px-1.5 select-none">
      <div className="flex min-w-0 items-center gap-1">
        {permissionMenu}
        {singleUse}
        {place}
        {!place && branch &&
          (onBranchSelect ? (
            <BranchMenu
              branches={branches ?? []}
              currentName={branch}
              repoName={branchRepoName}
              onSelect={onBranchSelect}
              onCreate={onBranchCreate}
            />
          ) : (
            <span className="flex min-w-0 items-center gap-1.5 px-1.5 text-[12.5px] leading-5 text-muted-foreground">
              <Icon name="branch" className="size-3.5 shrink-0" />
              <span className="truncate">{branch}</span>
            </span>
          ))}
        {work}
      </div>
      <div className="flex shrink-0 items-center gap-1">
        <ProxyQuickToggle />
        {costInfo.overBudget && (
          <span
            role="status"
            data-budget-alert
            className="text-caption-1-regular whitespace-nowrap text-text-error-primary"
          >
            {t("usage.budgetReached")}
          </span>
        )}
        {/* Separate controls: each opens only its own panel. */}
        {showCost && costInfo.value !== null && (
          <Dropdown isOpen={costOpen} onOpenChange={setCostOpen}>
            <DropdownTrigger
              aria-label={`${t("usage.costTitle")} ${costInfo.value}`}
              title={costOpen ? undefined : `${t("usage.costTitle")} ${costInfo.value}`}
              className={cx(TRAY_BUTTON, "shrink-0")}
            >
              <span className="flex items-center gap-1.5">
                <Coins aria-hidden className="size-3.5 shrink-0" />
                <CostBadge value={costInfo.value} headline={costInfo.headline} level={costInfo.level} />
              </span>
            </DropdownTrigger>
            <GlassPopover aria-label={t("usage.costTitle")} width={272}>
              {costInfo.cost && <CostLines {...costInfo.cost} />}
            </GlassPopover>
          </Dropdown>
        )}
        {effortMenu}
        <ContextMeter
          pct={usagePct ?? 0}
          max={contextMax ?? ASSUMED_CONTEXT_WINDOW}
          segments={contextSegments ?? []}
          onCompact={onCompactContext}
          onRefresh={onRefreshUsage}
          compacting={compacting}
          refreshing={refreshing}
          canCompact={canCompact}
          compactUnsupported={compactUnsupported}
          onManage={onManageContext}
          onFreshStart={onFreshStart}
          autoCompact={
            autoCompact && {
              ...autoCompact,
              disabled: autoCompactDisabled === true,
              onEnabledChange: onAutoCompactEnabledChange ?? (() => {}),
              onThresholdChange: onAutoCompactThresholdChange ?? (() => {}),
            }
          }
        />
        <LimitsMenu engine={engine} model={model} />
      </div>
    </div>
  );
}
