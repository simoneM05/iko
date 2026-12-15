import { type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import ArrowUp from "lucide-react/dist/esm/icons/arrow-up";
import CircleStop from "lucide-react/dist/esm/icons/circle-stop";
import { Focusable } from "react-aria-components";
import { Tooltip, TooltipContent } from "@thock/ui/components/base/tooltip/tooltip";
import { cx } from "@thock/ui/utils/cx";

/**
 * ComposerToolbar — the composer's bottom row: menu slots (add attachment,
 * CLI + model switcher, permission mode) on the left; the send button on the
 * right, which becomes a stop control while a turn streams.
 */
export function ComposerToolbar({
  addMenu,
  cliMenu,
  permissionMenu,
  streaming = false,
  disabled = false,
  disabledReason,
  onStop,
  onSend,
}: {
  /** Slot for the add-attachment menu (template AddMenu). */
  addMenu?: ReactNode;
  /** Slot for the CLI + model switcher (CliMenu). */
  cliMenu?: ReactNode;
  /** Slot for the permission-mode picker (PermissionMenu). */
  permissionMenu?: ReactNode;
  /** A turn is in flight: send becomes stop. */
  streaming?: boolean;
  /** Greys out send. */
  disabled?: boolean;
  /** Why send is inert ("prerequisite not met"): rendered as the send
   *  control's tooltip. Unlike `disabled`, it keeps the control hoverable and
   *  focusable (`aria-disabled` + a press guard) so the explanation is
   *  actually readable — see agent-limits-card's auto-compact switch. */
  disabledReason?: string;
  /** Fires on the stop button while streaming. */
  onStop?: () => void;
  /** Fires on the send button. */
  onSend: () => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="flex items-center gap-2 select-none">
      {addMenu}

      {cliMenu}

      {permissionMenu}

      <div aria-hidden className="min-w-0 flex-1" />

      {streaming ? (
        <button
          type="button"
          aria-label={t("chat.stop")}
          title={`${t("chat.stop")} · Esc`}
          onClick={() => onStop?.()}
          className="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-full bg-primary-solid p-1.5 hover:bg-primary-hover transition-opacity duration-200 ease"
        >
          <CircleStop className="size-[18px] text-on-primary" aria-hidden />
        </button>
      ) : disabledReason ? (
        // Precondition not met (no session / no workspace): stay hoverable and
        // focusable and say why. A native disabled button gets no hover, so the
        // tooltip would never show; hence aria-disabled + a click guard, the
        // same rule as the auto-compact toggle.
        <Tooltip>
          {/* The trigger must be wrapped in Focusable: AriaTooltipTrigger passes
              the ref and hover/focus handlers through FocusableContext. A bare DOM
              element leaves the trigger ref null, and the tooltip gets pinned to the
              top-left of the viewport instead of anchoring to the button (see the
              tooltip.tsx contract). */}
          <Focusable>
            <button
              type="button"
              aria-label={t("chat.send")}
              // Same as the existing agent-limits-card: only claim disabled when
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
              <ArrowUp className="size-[18px] text-[var(--k-on-accent)]" strokeWidth={2.25} aria-hidden />
            </button>
          </Focusable>
          <TooltipContent>{disabledReason}</TooltipContent>
        </Tooltip>
      ) : (
        <button
          type="button"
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
          <ArrowUp className="size-[18px] text-[var(--k-on-accent)]" strokeWidth={2.25} aria-hidden />
        </button>
      )}
    </div>
  );
}
