import { useState } from "react";
import { useReducedMotion } from "motion/react";
import { useTranslation } from "react-i18next";
import ChevronRight from "@thock/ui/icons/chevron-right";
import { AgentThinking } from "@thock/ui/components/application/agent-thinking/agent-thinking";
import { Collapsible } from "@thock/ui/components/application/collapsible/collapsible";
import { PlainButton } from "@thock/ui/components/base/buttons/plain-button";
import type { Message } from "@thock/ipc";
import { cx } from "@thock/ui/utils/cx";
import { compactSummaryText } from "../internal-rows";
import { ChatMarkdown } from "./ChatMarkdown";
import { QUIET_LINE } from "./ThreadHead";
import { useTimelineVisible } from "./timeline-visibility";

const RULE = <span aria-hidden className="h-px min-w-4 flex-1 bg-separator-border" />;

/** The point where the chat was summed up to free its memory: a line across
 *  the conversation, because what is above it is no longer read as it was
 *  written. It moves and counts the time while the summary is being made, says
 *  how it ended, and opens the summary when the transcript has it. */
export function CompactionLine({ since, summary, notCompacted, workspacePath = "" }: {
  /** When the compaction still in progress began. */
  since?: number;
  summary?: string;
  notCompacted?: Message["notCompacted"];
  workspacePath?: string;
}) {
  const { t } = useTranslation();
  const visible = useTimelineVisible();
  const reduceMotion = useReducedMotion() ?? false;
  const [open, setOpen] = useState(false);
  // The summary is long: it is drawn from the first time it is asked for.
  const [asked, setAsked] = useState(false);
  const running = since !== undefined;
  const ended = notCompacted === "failed" ? "chat.compactionFailed"
    : notCompacted === "stopped" ? "chat.compactionStopped"
      : "chat.compactedContext";
  return (
    <div data-testid="compaction-line" data-state={running ? "running" : notCompacted ?? "done"}>
      <div className="flex items-center gap-4 py-2">
        {RULE}
        {running ? (
          <AgentThinking variant="wave" label={t("chat.compactingContext")} startedAt={since} paused={!visible} />
        ) : summary ? (
          <PlainButton
            aria-expanded={open}
            title={t(open ? "chat.hideSummary" : "chat.readSummary")}
            onClick={() => {
              setAsked(true);
              setOpen(!open);
            }}
            className={cx(QUIET_LINE, "flex cursor-pointer items-center gap-2")}
          >
            {t(ended)}
            <ChevronRight aria-hidden className={cx("size-3.5 shrink-0 transition-transform duration-150", open && "rotate-90")} />
          </PlainButton>
        ) : (
          <span className="text-[13.5px] leading-5 text-text-tertiary">{t(ended)}</span>
        )}
        {RULE}
      </div>
      {summary && (
        <Collapsible open={open} seconds={reduceMotion ? 0 : 0.3}>
          {asked && (
            <div className="max-h-[50vh] overflow-y-auto rounded-2xl bg-background-secondary-default px-4 py-3">
              <ChatMarkdown text={compactSummaryText(summary)} workspacePath={workspacePath} />
            </div>
          )}
        </Collapsible>
      )}
    </div>
  );
}
