import { memo, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import ChevronRight from "@thock/ui/icons/chevron-right";
import Terminal from "@thock/ui/icons/terminal";
import { PlainButton } from "@thock/ui/components/base/buttons/plain-button";
import { setUiPref, useUiPrefs } from "@thock/ui/kit/ui-prefs";
import { cx } from "@thock/ui/utils/cx";
import { useTimelineVisible } from "./timeline-visibility";

/** The quiet line of the thread: one size, one grey, white under the pointer. */
export const QUIET_LINE =
  "rounded-md text-[13.5px] leading-5 text-text-tertiary outline-none transition-colors hover:text-text-primary focus-visible:ring-2 focus-visible:ring-border-focus-ring";

/** "46 s", "4 min", "1 h 12 min": how long, not a stopwatch. */
export function roughDuration(ms: number): string {
  const seconds = Math.max(1, Math.round(ms / 1000));
  if (seconds < 60) return `${seconds} s`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  const rest = minutes % 60;
  return `${Math.floor(minutes / 60)} h${rest ? ` ${rest} min` : ""}`;
}

/** "0:46", ticking while the chat is in view. */
function Clock({ since }: { since: number }) {
  const { t } = useTranslation();
  const visible = useTimelineVisible();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!visible) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [visible, since]);
  const seconds = Math.max(0, Math.floor((now - since) / 1000));
  const time = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
  return <span className="tabular-nums">{t("chat.thread.working", { time })}</span>;
}

/** The first line of a thread: how the work is going, or how it went. */
export const ThreadHead = memo(function ThreadHead({ turnKey, steps, tools, agents, live, since, duration, folded, onFold }: {
  turnKey: number;
  steps: number;
  tools: number;
  agents: number;
  live: boolean;
  since: number | null;
  /** How long the finished turn took; null when the history does not say. */
  duration: number | null;
  folded: boolean;
  onFold: (turnKey: number, folded: boolean) => void;
}) {
  const { t } = useTranslation();
  const shown = useUiPrefs().toolRows === "open";
  const summary = [
    duration ? t("chat.thread.worked", { time: roughDuration(duration) }) : t("chat.thread.done"),
    // Work done in one go has no steps to count: its commands say more.
    steps > 1 ? t("chat.thread.steps", { count: steps }) : tools > 0 && t("chat.toolCalls", { count: tools }),
    agents > 0 && t("chat.thread.agents", { count: agents }),
  ].filter(Boolean).join(", ");
  return (
    <div className="flex items-center justify-between gap-4 pb-1" data-thread-head={turnKey}>
      <PlainButton
        aria-expanded={!folded}
        onClick={() => onFold(turnKey, !folded)}
        className={cx(QUIET_LINE, "flex min-w-0 cursor-pointer items-center gap-2")}
      >
        <span className="truncate">
          {!live ? summary : since ? <Clock since={since} /> : t("chat.thread.workingNow")}
        </span>
        <ChevronRight aria-hidden className={cx("size-3.5 shrink-0 transition-transform duration-150", !folded && "rotate-90")} />
      </PlainButton>
      <PlainButton
        aria-pressed={shown}
        onClick={() => {
          setUiPref("toolRows", shown ? "folded" : "open");
          // Asking for the commands of a closed thread opens it.
          if (!shown && folded) onFold(turnKey, false);
        }}
        className={cx(QUIET_LINE, "flex shrink-0 cursor-pointer items-center gap-[7px]")}
      >
        <Terminal aria-hidden className="size-3.5" />
        {t(shown ? "chat.thread.hideCommands" : "chat.thread.showCommands")}
      </PlainButton>
    </div>
  );
});

/** Stands for the older steps of the work in progress. */
export const EarlierSteps = memo(function EarlierSteps({ turnKey, count, open, onToggle }: {
  turnKey: number;
  count: number;
  open: boolean;
  onToggle: (turnKey: number) => void;
}) {
  const { t } = useTranslation();
  return (
    <PlainButton
      aria-expanded={open}
      onClick={() => onToggle(turnKey)}
      className={cx(QUIET_LINE, "flex cursor-pointer items-center gap-2")}
    >
      {t("chat.thread.earlier", { count })}
      <ChevronRight aria-hidden className={cx("size-3.5 transition-transform duration-150", open && "rotate-90")} />
    </PlainButton>
  );
});
