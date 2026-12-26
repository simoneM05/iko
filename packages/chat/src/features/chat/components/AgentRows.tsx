import { memo, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import Check from "@thock/ui/icons/check";
import LoaderCircle from "@thock/ui/icons/loader-circle";
import Square from "@thock/ui/icons/square";
import TriangleAlert from "@thock/ui/icons/triangle-alert";
import { PlainButton } from "@thock/ui/components/base/buttons/plain-button";
import { cx } from "@thock/ui/utils/cx";
import { useChatStore } from "../store";
import { useScopedSessionKey } from "../split/session-scope";
import type { TaskRun } from "../store/tasks";
import { useAgentPanel } from "../agent-panel";
import { agentActivity, agentOfItem, type AgentView } from "./agent-view";
import { roughDuration } from "./ThreadHead";
import type { ProcessItem } from "./timeline-rows";
import { useTimelineVisible } from "./timeline-visibility";

export function AgentStateIcon({ status }: { status: TaskRun["status"] }) {
  if (status === "running") return <LoaderCircle aria-hidden className="size-3.5 animate-spin motion-reduce:animate-none" />;
  if (status === "failed") return <TriangleAlert aria-hidden className="size-3.5 text-text-error-primary" />;
  if (status === "stopped") return <Square aria-hidden className="size-3" />;
  return <Check aria-hidden className="size-3.5" />;
}

/** How long it took, or has been going. */
export function TaskTime({ task }: { task: TaskRun }) {
  const visible = useTimelineVisible();
  const running = task.status === "running";
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!running || !visible) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [running, visible]);
  const ms = running ? now - task.startedAt : task.durationMs;
  return ms ? <span className="tabular-nums">{roughDuration(ms)}</span> : null;
}

/** What the row of an agent says after its name. */
export function useAgentLine(agent: AgentView, sessionKey: string): string {
  const { t } = useTranslation();
  const steps = useChatStore((s) => s.bySession[sessionKey]?.agentSteps?.[agent.callId]);
  const mine = useAgentPanel((s) => agent.task !== undefined && s.stopped.has(agent.task.id));
  if (agent.detached) return t("chat.agentWork.background");
  if (agent.status === "running") return agentActivity(agent, steps) ?? t("chat.agentWork.working");
  if (agent.status === "stopped") return t(mine ? "chat.agentWork.stoppedByYou" : "chat.agentWork.stopped");
  if (agent.status === "failed") return agent.result?.split("\n")[0] || t("chat.agentWork.failed");
  return agent.result?.split("\n").find((line) => line.trim())?.replace(/^[#>*\s]+|\*\*/g, "") ?? t("chat.agentStatusDone");
}

export function useTaskOfCall(sessionKey: string, callId: string): TaskRun | undefined {
  return useChatStore((s) => {
    const tasks = s.bySession[sessionKey]?.tasks;
    if (!tasks) return undefined;
    for (const id in tasks) if (tasks[id].toolCallId === callId) return tasks[id];
    return undefined;
  });
}

const AgentRow = memo(function AgentRow({ item, live, sessionKey }: { item: ProcessItem; live: boolean; sessionKey: string }) {
  const callId = item.callId ?? "";
  const agent = agentOfItem(item, useTaskOfCall(sessionKey, callId), live);
  const line = useAgentLine(agent, sessionKey);
  const open = useAgentPanel((s) => s.panel?.sessionKey === sessionKey && s.panel.callId === callId);
  const toggle = useAgentPanel((s) => s.toggle);
  return (
    <PlainButton
      data-agent-pop
      aria-expanded={open}
      onClick={() => toggle({ sessionKey, callId })}
      className={cx(
        "-mx-2 grid h-8 cursor-pointer grid-cols-[14px_minmax(0,auto)_minmax(0,1fr)_auto] items-center gap-3 rounded-lg px-2 text-left text-[13.5px] text-text-tertiary outline-none transition-colors hover:bg-background-secondary-hover focus-visible:ring-2 focus-visible:ring-border-focus-ring",
        open && "bg-background-secondary-hover",
      )}
    >
      <span className="flex justify-center"><AgentStateIcon status={agent.status} /></span>
      <span className={cx("truncate", agent.status === "running" && "text-text-primary")}>{agent.name}</span>
      <span className="truncate">{line}</span>
      <span>{agent.task && <TaskTime task={agent.task} />}</span>
    </PlainButton>
  );
});

/** The agents a step started, one line each: name, what it is doing or what it
 *  found, how long. A click opens its work. */
export function AgentRows({ items, live }: { items: ProcessItem[]; live: boolean }) {
  const sessionKey = useScopedSessionKey();
  return (
    <div className="mt-0.5 flex flex-col">
      {items.map((item, i) => <AgentRow key={item.callId ?? i} item={item} live={live} sessionKey={sessionKey} />)}
    </div>
  );
}
