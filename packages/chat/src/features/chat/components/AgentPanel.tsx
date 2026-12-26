import { Fragment, useCallback, useEffect, useMemo, useRef } from "react";
import { useTranslation } from "react-i18next";
import X from "@thock/ui/icons/x";
import { PlainButton } from "@thock/ui/components/base/buttons/plain-button";
import { formatTokens } from "@thock/ui/utils/format-tokens";
import { cx } from "@thock/ui/utils/cx";
import { useAgentPanel, useDismiss } from "../agent-panel";
import { modelDisplayName } from "../model-display-name";
import { useChatFileOpener } from "../open-chat-file";
import { useChatStore } from "../store";
import type { AgentStep, TaskRun } from "../store/tasks";
import { agentOfItem, agentOfTask, itemOfStep } from "./agent-view";
import { AgentStateIcon, TaskTime, useAgentLine, useTaskOfCall } from "./AgentRows";
import { CommandRow } from "./CommandRow";
import { ChatMarkdown } from "./ChatMarkdown";
import type { ProcessItem } from "./timeline-rows";

export function StopButton({ task, name }: { task: TaskRun; name: string }) {
  const { t } = useTranslation();
  const stop = useAgentPanel((s) => s.stop);
  const asked = useAgentPanel((s) => s.stopped.has(task.id));
  return (
    <PlainButton
      aria-label={t("chat.agentWork.stopOne", { name })}
      disabled={asked}
      onClick={() => stop(task)}
      className="h-7 shrink-0 cursor-pointer rounded-lg border border-border-button-default px-2.5 text-[13.5px] text-text-primary outline-none transition-colors hover:bg-(--k-glass-hover) focus-visible:ring-2 focus-visible:ring-border-focus-ring disabled:cursor-wait disabled:opacity-60"
    >
      {t("chat.agentWork.stop")}
    </PlainButton>
  );
}

function Steps({ steps, workspacePath }: { steps: readonly AgentStep[]; workspacePath: string }) {
  const opener = useChatFileOpener(workspacePath);
  return steps.map((step, i) => (
    <Fragment key={i}>
      {step.type === "tool" ? (
        <CommandRow item={itemOfStep(step)} opener={opener} workspacePath={workspacePath} />
      ) : (
        <p className={cx("mt-3 whitespace-pre-wrap break-words first:mt-0", step.type === "thinking" ? "text-text-tertiary" : "text-text-primary")}>
          {step.text.trim()}
        </p>
      )}
    </Fragment>
  ));
}

/** The work of one agent, beside the chat: what it was asked, each step with
 *  its commands, what it answered. The others of the same turn are a tab away. */
export function AgentPanel({ items, callId, live, sessionKey, workspacePath }: {
  /** Agents the turn started. */
  items: readonly ProcessItem[];
  callId: string;
  live: boolean;
  sessionKey: string;
  workspacePath: string;
}) {
  const { t } = useTranslation();
  const { toggle, close } = useAgentPanel.getState();
  const task = useTaskOfCall(sessionKey, callId);
  const steps = useChatStore((s) => s.bySession[sessionKey]?.agentSteps?.[callId]);
  const item = items.find((entry) => entry.callId === callId);
  const agent = useMemo(
    () => item ? agentOfItem(item, task, live) : task && agentOfTask(task),
    [item, task, live],
  );
  const dismiss = useCallback(() => close(), [close]);
  useDismiss(agent !== undefined, dismiss);
  const bodyRef = useRef<HTMLDivElement>(null);
  // Follow the work while the reader is at its end.
  const atEnd = useRef(true);
  useEffect(() => { atEnd.current = true; }, [callId]);
  useEffect(() => {
    const body = bodyRef.current;
    if (body && atEnd.current && agent?.status === "running") body.scrollTop = body.scrollHeight;
  }, [steps, agent?.status]);
  if (!agent) return null;
  const facts = [
    task?.model && modelDisplayName(task.model),
    task && <TaskTime task={task} />,
    task?.tokens && t("chat.agentWork.tokens", { n: formatTokens(task.tokens) }),
  ].filter(Boolean);
  const quiet = "text-[13.5px] text-text-tertiary";
  return (
    <section
      data-agent-pop
      aria-label={t("chat.agentWork.panel", { name: agent.name })}
      className="k-glass absolute top-16 right-4 bottom-3 z-20 flex w-[444px] max-w-[calc(100%-32px)] flex-col p-2.5 text-[14px] leading-[1.55]"
    >
      <div className="flex items-center gap-1">
        <div className="flex min-w-0 flex-1 gap-0.5 overflow-x-auto scrollbar-none">
          {(items.length > 0 ? items : [null]).map((entry) => {
            const id = entry?.callId ?? callId;
            return (
              <PlainButton
                key={id}
                aria-pressed={id === callId}
                onClick={() => id !== callId && toggle({ sessionKey, callId: id })}
                className={cx(
                  "h-[30px] max-w-40 shrink-0 cursor-pointer truncate rounded-lg px-2.5 outline-none hover:text-text-primary focus-visible:ring-2 focus-visible:ring-border-focus-ring focus-visible:ring-inset",
                  quiet,
                  id === callId && "bg-(--k-glass-hover) text-text-primary",
                )}
              >
                {entry && id !== callId ? agentOfItem(entry, undefined, live).name : agent.name}
              </PlainButton>
            );
          })}
        </div>
        <PlainButton
          aria-label={t("common.close")}
          onClick={close}
          className="flex size-[30px] shrink-0 cursor-pointer items-center justify-center rounded-lg text-text-tertiary outline-none hover:text-text-primary focus-visible:ring-2 focus-visible:ring-border-focus-ring"
        >
          <X aria-hidden className="size-4" />
        </PlainButton>
      </div>
      <div
        ref={bodyRef}
        tabIndex={0}
        role="region"
        aria-label={t("chat.agentWork.panel", { name: agent.name })}
        onScroll={(event) => {
          const box = event.currentTarget;
          atEnd.current = box.scrollHeight - box.scrollTop - box.clientHeight < 40;
        }}
        className="min-h-0 flex-1 overflow-y-auto px-2.5 pt-3.5 pb-2 select-text outline-none"
      >
        {agent.prompt && (
          <>
            <h3 className={quiet}>{t("chat.agentWork.task")}</h3>
            <p className="mb-4 whitespace-pre-wrap break-words text-text-primary">{agent.prompt}</p>
          </>
        )}
        {steps?.length ? <Steps steps={steps} workspacePath={workspacePath} /> : (
          <p className={quiet}>{t(agent.status === "running" ? "chat.agentWork.waiting" : "chat.agentWork.noSteps")}</p>
        )}
        {agent.status !== "running" && agent.result && (
          <>
            <h3 className={cx(quiet, "mt-4")}>{t("chat.agentWork.result")}</h3>
            <ChatMarkdown text={agent.result} workspacePath={workspacePath} />
          </>
        )}
      </div>
      <div className={cx(quiet, "flex min-h-9 items-center gap-2 px-2.5 pt-1.5")}>
        <span className="min-w-0 flex-1 truncate">
          {facts.map((fact, i) => <Fragment key={i}>{i > 0 && " · "}{fact}</Fragment>)}
        </span>
        {task?.status === "running" && <StopButton task={task} name={agent.name} />}
      </div>
    </section>
  );
}

function TaskLine({ task, sessionKey }: { task: TaskRun; sessionKey: string }) {
  const agent = useMemo(() => agentOfTask(task), [task]);
  const line = useAgentLine(agent, sessionKey);
  const toggle = useAgentPanel((s) => s.toggle);
  return (
    <li className="flex items-center gap-2.5 rounded-xl pr-1 hover:bg-(--k-glass-hover)">
      <PlainButton
        onClick={() => toggle({ sessionKey, callId: agent.callId })}
        className="grid h-[38px] min-w-0 flex-1 cursor-pointer grid-cols-[16px_minmax(0,auto)_minmax(0,1fr)_auto] items-center gap-2.5 rounded-xl pl-2.5 text-left text-[13.5px] text-text-tertiary outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring focus-visible:ring-inset"
      >
        <span className="flex justify-center"><AgentStateIcon status={task.status} /></span>
        <span className="truncate text-text-primary">{agent.name}</span>
        <span className="truncate">{line}</span>
        <span className="shrink-0 whitespace-nowrap">
          {task.model && `${modelDisplayName(task.model)} · `}<TaskTime task={task} />
        </span>
      </PlainButton>
      {task.status === "running" && <StopButton task={task} name={agent.name} />}
    </li>
  );
}

/** Every agent of the chat, with who works and who is done; one or all of them
 *  can be stopped. */
export function AgentList({ tasks, sessionKey }: { tasks: readonly TaskRun[]; sessionKey: string }) {
  const { t } = useTranslation();
  const stop = useAgentPanel((s) => s.stop);
  const running = tasks.filter((task) => task.status === "running");
  const count = (status: TaskRun["status"]) => tasks.filter((task) => task.status === status).length;
  const summary = ([
    ["running", "countWorking"], ["completed", "countDone"], ["failed", "countFailed"], ["stopped", "countStopped"],
  ] as const).flatMap(([status, key]) => {
    const n = count(status);
    return n > 0 ? [t(`chat.agentWork.${key}`, { count: n })] : [];
  }).join(", ");
  return (
    <div className="p-2">
      <div className="flex h-9 items-center pr-1 pl-2.5 text-[13.5px] text-text-tertiary">
        <span>{summary}</span>
        {running.length > 1 && (
          <PlainButton
            onClick={() => running.forEach(stop)}
            className="ml-auto h-[30px] cursor-pointer rounded-lg px-2.5 outline-none hover:text-text-primary focus-visible:ring-2 focus-visible:ring-border-focus-ring"
          >
            {t("chat.agentWork.stopAll")}
          </PlainButton>
        )}
      </div>
      <ul>
        {tasks.map((task) => <TaskLine key={task.id} task={task} sessionKey={sessionKey} />)}
      </ul>
    </div>
  );
}
