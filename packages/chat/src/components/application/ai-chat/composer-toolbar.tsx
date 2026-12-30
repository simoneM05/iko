import { PlainButton } from "@thock/ui/components/base/buttons/plain-button";
import { type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import AtSign from "@thock/ui/icons/at-sign";
import ArrowUp from "@thock/ui/icons/arrow-up";
import Clock from "@thock/ui/icons/clock";
import Stop from "@thock/ui/icons/stop";
import { Tooltip, TooltipContent, TooltipTrigger } from "@thock/ui/components/base/tooltip/tooltip";
import { cx } from "@thock/ui/utils/cx";
import type { SendWhileRunning } from "../../../features/chat/store";
import { QueueSend } from "./queue-send";

/**
 * ComposerToolbar — the composer's bottom row: add and cite on the left; on the right
 * the model and the send button, which becomes stop while a turn streams.
 */
export function ComposerToolbar({
  addMenu,
  onCite,
  cliMenu,
  streaming = false,
  disabled = false,
  disabledReason,
  onStop,
  onSend,
  sendLater,
  whileRunning,
}: {
  /** Slot for the add-attachment menu (template AddMenu). */
  addMenu?: ReactNode;
  /** Opens the `@` picker; only while something is attached. */
  onCite?: () => void;
  /** Slot for the CLI + model switcher (CliMenu). */
  cliMenu?: ReactNode;
  /** A turn is in flight: send becomes stop. */
  streaming?: boolean;
  /** Greys out send. */
  disabled?: boolean;
  /** Why send is inert ("prerequisite not met"): rendered as the send
   *  control's tooltip. Unlike `disabled`, it keeps the control hoverable and
   *  focusable (`aria-disabled` + a press guard) so the explanation is
   *  actually readable — see context-meter's auto-compact switch. */
  disabledReason?: string;
  /** Fires on the stop button while streaming. */
  onStop?: () => void;
  /** Fires on the send button. */
  onSend: () => void;
  /** The plan limit is used up: send when it resets. */
  sendLater?: { label: string; onSend: () => void };
  /** The ways to send while a turn streams, beside stop. */
  whileRunning?: { steers: boolean; onSend: (how: SendWhileRunning) => void };
}) {
  const { t } = useTranslation();
  return (
    <div className="@container/composer flex items-center gap-2 select-none">
      {addMenu}
      {onCite && (
        <PlainButton
          aria-label={t("chat.citeAttachment")}
          title={t("chat.citeAttachment")}
          // The caret stays where the reference goes.
          onMouseDown={(event) => event.preventDefault()}
          onClick={onCite}
          className="-ml-1.5 flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-full text-muted-foreground transition-colors duration-(--k-dur-fast) hover:bg-(--k-tray-hover) hover:text-foreground"
        >
          <AtSign className="size-4" aria-hidden />
        </PlainButton>
      )}

      <div aria-hidden className="min-w-0 flex-1" />

      {cliMenu}

      {sendLater && !disabled && (
        <PlainButton
          data-send-later
          onClick={sendLater.onSend}
          className="flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-full px-3 text-[12.5px] leading-5 font-medium whitespace-nowrap text-foreground transition-colors duration-(--k-dur-fast) hover:bg-(--k-tray-hover)"
        >
          <Clock className="size-3.5 shrink-0" aria-hidden />
          {sendLater.label}
        </PlainButton>
      )}

      {streaming && !disabled && whileRunning && <QueueSend {...whileRunning} />}

      {streaming ? (
        <PlainButton
          aria-label={t("chat.stop")}
          title={`${t("chat.stop")} · Esc`}
          onClick={() => onStop?.()}
          className="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-full bg-primary-solid p-1.5 hover:bg-primary-hover transition-opacity duration-200 ease"
        >
          <Stop className="size-3 text-on-primary" aria-hidden />
        </PlainButton>
      ) : disabledReason ? (
        // Precondition not met (no session / no workspace): stay hoverable and
        // focusable and say why. A native disabled button gets no hover, so the
        // tooltip would never show; hence aria-disabled + a click guard, the
        // same rule as the auto-compact toggle.
        <Tooltip>
          <TooltipTrigger>
            <PlainButton
              aria-label={t("chat.send")}
              // Same as context-meter: only claim disabled when
              // actually disabled.
              aria-disabled={disabled || undefined}
              onClick={() => {
                if (disabled) return;
                onSend();
              }}
              className={cx(
                "flex size-8 shrink-0 items-center justify-center rounded-full bg-accent-solid p-1.5 transition-opacity duration-200 ease",
                // Keyboard reachability is the whole point of this branch (native
                // disabled gets no focus), so the focus ring must be set explicitly.
                "outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring",
                disabled ? "cursor-not-allowed opacity-50" : "cursor-pointer",
              )}
            >
              <ArrowUp className="size-4 text-[var(--k-on-accent)]" aria-hidden />
            </PlainButton>
          </TooltipTrigger>
          <TooltipContent>{disabledReason}</TooltipContent>
        </Tooltip>
      ) : (
        <PlainButton
          aria-label={t("chat.send")}
          disabled={disabled}
          onClick={onSend}
          className={cx(
            "flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-full bg-accent-solid p-1.5 hover:brightness-110 transition-opacity duration-200 ease",
            // Matches the disabled branch above at opacity-50 (§3: disabled state
            // 50-60): the same send button should not jump between two greys
            // depending on whether there is an explanation.
            disabled && "cursor-not-allowed opacity-50",
          )}
        >
          <ArrowUp className="size-4 text-[var(--k-on-accent)]" aria-hidden />
        </PlainButton>
      )}
    </div>
  );
}
