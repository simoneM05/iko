import { memo, useState } from "react";
import { useTranslation } from "react-i18next";
import Check from "@thock/ui/icons/check";
import ChevronDown from "@thock/ui/icons/chevron-down";
import Copy from "@thock/ui/icons/copy";
import GitFork from "@thock/ui/icons/git-fork";
import { PlainButton } from "@thock/ui/components/base/buttons/plain-button";
import { Dropdown, DropdownTrigger } from "@thock/ui/components/base/dropdown/dropdown";
import { GlassPopover, GlassRow } from "@thock/ui/components/base/dropdown/glass-menu";
import { CLI_DISPLAY_NAMES } from "@thock/ui/components/foundations/icons/engine-brands";
import { cx } from "@thock/ui/utils/cx";
import { useCopied } from "@thock/ipc/hooks/use-copied";
import { errorText } from "@thock/ipc/errors";
import type { Message } from "@thock/ipc";
import { reportActionError } from "@thock/workbench/session";
import type { ForkUnavailable } from "../fork";
import { sessionKey } from "../store/persistence";
import { useChatStore } from "../store";
import { useScopedSession } from "../split/session-scope";
import { answerText, chatText, earlierMessages, questionAndAnswer, turnCommands } from "./conversation-text";

/** Buttons under an answer: words, not only an icon (ui-ux-spec §3). */
const FOOT =
  "flex h-8 cursor-pointer items-center gap-[7px] rounded-lg px-2 text-[13.5px] text-text-tertiary outline-none transition-colors hover:bg-background-tertiary-hover hover:text-text-primary focus-visible:ring-2 focus-visible:ring-border-focus-ring";
/** Two kinds of disabled, kept apart (ui-ux-spec §3): busy waits, the rest is
 *  not possible now. `aria-disabled` is the one that can explain itself: a
 *  native disabled button gets no hover and no focus. */
const FROZEN =
  "disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent disabled:hover:text-text-tertiary aria-disabled:cursor-not-allowed aria-disabled:opacity-50 aria-disabled:hover:bg-transparent aria-disabled:hover:text-text-tertiary";
const BUSY = "disabled:cursor-wait disabled:opacity-70";

function CopyMenu({ message, disabled, copy }: { message: Message; disabled: boolean; copy: (text: string) => void }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const scoped = useScopedSession();
  const key = scoped ? sessionKey(scoped.engine, scoped.sessionId, scoped.workspacePath) : "";
  // Read on demand: a subscription would redraw every answer on every token.
  const messages = () => useChatStore.getState().bySession[key]?.messages ?? [message];
  const commands = open ? turnCommands(messages(), message) : "";
  const pick = (text: string) => {
    setOpen(false);
    copy(text);
  };
  const copyAll = async () => {
    setOpen(false);
    const before = useChatStore.getState().bySession[key]?.nextBefore;
    try {
      const earlier = before && scoped?.sessionId ? await earlierMessages(scoped.engine, scoped.sessionId, before) : [];
      copy(chatText([...earlier, ...messages()], t("chat.thread.you"), CLI_DISPLAY_NAMES[scoped?.engine ?? ""] ?? scoped?.engine ?? ""));
    } catch (error) {
      reportActionError(t("chat.thread.copyAllFailed", { reason: errorText(error) }));
    }
  };
  return (
    <Dropdown isOpen={open} onOpenChange={setOpen}>
      <DropdownTrigger
        aria-label={t("chat.thread.copyMenu")}
        disabled={disabled}
        className={cx(FOOT, FROZEN, "w-7 justify-center px-0")}
      >
        <ChevronDown aria-hidden className="size-3.5" />
      </DropdownTrigger>
      <GlassPopover aria-label={t("chat.thread.copyMenu")} placement="top start">
        <GlassRow onClick={() => pick(answerText(messages(), message))}>{t("chat.thread.copyAnswer")}</GlassRow>
        <GlassRow onClick={() => pick(questionAndAnswer(messages(), message))}>{t("chat.thread.copyBoth")}</GlassRow>
        {commands && <GlassRow onClick={() => pick(commands)}>{t("chat.thread.copyCommands")}</GlassRow>}
        <GlassRow onClick={() => void copyAll()}>{t("chat.thread.copyAll")}</GlassRow>
      </GlassPopover>
    </Dropdown>
  );
}

/** Fork from this answer. Unavailable it keeps its place: hidden while the
 *  reply streams it would pop up at the end, and a reason that cannot be
 *  guessed (engine, images only) is said in its title. */
function ForkButton({ unavailable, onFork }: { unavailable: ForkUnavailable | null; onFork: () => void }) {
  const { t } = useTranslation();
  const reason =
    unavailable === "engine"
      ? t("chat.forkUnavailableEngine")
      : unavailable === "image-only"
        ? t("chat.forkUnavailableImageOnly")
        : null;
  return (
    <PlainButton
      title={reason ?? t("chat.thread.forkHint")}
      aria-disabled={reason ? true : undefined}
      disabled={unavailable !== null && !reason}
      onClick={() => unavailable === null && onFork()}
      className={cx(FOOT, unavailable === "busy" ? BUSY : FROZEN, "message-fork-btn")}
    >
      {/* Not the branch icon: that one is git's, in the same window. */}
      <GitFork aria-hidden className="size-[15px]" />
      {t("chat.thread.fork")}
    </PlainButton>
  );
}

/** Copy (the answer at once, the rest in a menu) and Fork, under the text that
 *  closes a turn. Both wait for the end of the reply: half a sentence must not
 *  be copied under a "Copied". */
export const AnswerActions = memo(function AnswerActions({ message, live, showFork, forkUnavailable, onFork }: {
  message: Message;
  live: boolean;
  /** False when the question of the turn is not loaded: nowhere to fork from. */
  showFork: boolean;
  forkUnavailable: ForkUnavailable | null;
  onFork: () => void;
}) {
  const { t } = useTranslation();
  const { copied, copy } = useCopied();
  return (
    // The glyph, not its hit area, lines up with the text above.
    <div className="-ml-2 flex items-center gap-1">
      <span className="flex">
        <PlainButton disabled={live} onClick={() => copy(message.text)} className={cx(FOOT, FROZEN, "message-copy-btn pr-1")}>
          {copied ? <Check aria-hidden className="size-[15px]" /> : <Copy aria-hidden className="size-[15px]" />}
          {copied ? t("chat.copied") : t("chat.copy")}
        </PlainButton>
        <CopyMenu message={message} disabled={live} copy={copy} />
      </span>
      {showFork && <ForkButton unavailable={forkUnavailable} onFork={onFork} />}
    </div>
  );
});
