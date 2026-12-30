import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { AgentThinking } from "@thock/ui/components/application/agent-thinking/agent-thinking";
import { expectsOutput, livePhase, type LivePhase } from "../live-phase";
import { checkResponseSelection } from "../response-check";
import { RUN_SILENCE_WARN_MS } from "../run-activity";
import type { SessionState } from "../store/stream";
import { ResponseCheckBadge } from "./response-check-badge";
import { useTimelineVisible } from "./timeline-visibility";

/** Quick calls follow one another: a phase shorter than this is not written,
 *  or the line would flicker. */
const STEADY_MS = 400;

function useSteady(phase: LivePhase): LivePhase {
  const [shown, setShown] = useState(phase);
  const same = shown.kind === phase.kind && shown.tool === phase.tool && shown.agents === phase.agents;
  // What asks something of the user, or stops the turn, is said at once.
  const now = phase.kind === "awaiting_user" || phase.kind === "retrying";
  useEffect(() => {
    if (same || now) return;
    const timer = window.setTimeout(() => setShown(phase), STEADY_MS);
    return () => window.clearTimeout(timer);
    // The phase is a new object at each token: its fields say if it changed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [same, now, phase.kind, phase.tool, phase.agents]);
  return now ? phase : shown;
}

/** True once nothing has reached the chat for two minutes. */
function useSilent(messages: SessionState["messages"], watch: boolean): boolean {
  const [silent, setSilent] = useState(false);
  useEffect(() => {
    setSilent(false);
    if (!watch) return;
    const timer = window.setTimeout(() => setSilent(true), RUN_SILENCE_WARN_MS);
    return () => window.clearTimeout(timer);
  }, [messages, watch]);
  return silent;
}

/** The one line of a chat that moves while its agent works: what it is doing
 *  and since when. It stands still when nobody is working: a question for the
 *  user, a retry, a long silence. Model and tokens are in the panel it opens. */
export function LiveLine({ session }: { session: SessionState }) {
  const { t } = useTranslation();
  const visible = useTimelineVisible();
  const { messages, retry, compaction, tasks } = session;
  const phase = useSteady(useMemo(
    () => livePhase({ messages, retry, compaction, tasks }),
    [messages, retry, compaction, tasks],
  ));
  const silent = useSilent(messages, expectsOutput(phase.kind));
  const mismatch = useMemo(() => {
    const check = checkResponseSelection(session.responseCheck);
    return check.visible && check.verdict === "mismatch";
  }, [session.responseCheck]);

  const label = phase.kind === "retrying" && retry
    ? retry.max > 0
      ? t("chat.retrying", { attempt: retry.attempt, max: retry.max })
      : t("chat.retryingNoMax", { attempt: retry.attempt })
    : silent
      ? t("chat.live.silent")
      : phase.kind === "tools"
        ? t(`chat.live.tool.${phase.tool}`)
        : t(`chat.live.${phase.kind}`, { count: phase.agents });
  return (
    <span className="block" title={retry?.message || undefined} data-live-phase={silent ? "silent" : phase.kind}>
      <AgentThinking
        variant="wave"
        label={label}
        className="py-2"
        shimmer={false}
        tone={silent || phase.kind === "retrying" ? "warning" : undefined}
        still={silent || phase.kind === "retrying" || phase.kind === "awaiting_user"}
        paused={!visible}
        startedAt={session.turnStartedAt ?? undefined}
        metaExtra={mismatch && <ResponseCheckBadge check={session.responseCheck} />}
      />
    </span>
  );
}
