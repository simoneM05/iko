import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { ipc } from "@thock/ipc";
import { errorText } from "@thock/ipc/errors";
import { PlainButton } from "@thock/ui/components/base/buttons/plain-button";
import type { TaskRun } from "../store/tasks";
import { AgentStateIcon, TaskTime } from "./AgentRows";
import { StopButton } from "./AgentPanel";

const REFRESH_MS = 2000;

/** The end of what a command wrote; read again while it runs and is open. */
function Output({ task }: { task: TaskRun }) {
  const { t } = useTranslation();
  const [text, setText] = useState<string | null>(null);
  const { runId, id, status, hasOutput } = task;
  useEffect(() => {
    if (!hasOutput) return;
    let alive = true;
    let timer = 0;
    const read = () => {
      void ipc.taskOutput(runId, id).then(
        (output) => { if (alive) setText(output); },
        (error: unknown) => { if (alive) setText(errorText(error)); },
      ).finally(() => {
        if (alive && status === "running") timer = window.setTimeout(read, REFRESH_MS);
      });
    };
    read();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [runId, id, status, hasOutput]);
  return (
    <pre className="mx-2.5 mb-2 max-h-56 overflow-auto rounded-lg bg-(--k-glass-hover) px-3 py-2 font-mono text-[12.5px] leading-5 break-words whitespace-pre-wrap text-text-tertiary select-text">
      {text?.trim() ? text.replace(/^\s*\n|\s+$/g, "") : t("chat.agentWork.noOutput")}
    </pre>
  );
}

/** Commands that go on behind the chat: what they write, and a way to stop
 *  them. */
export function ShellList({ tasks }: { tasks: readonly TaskRun[] }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState<string | null>(null);
  return (
    <ul className="p-2">
      {tasks.map((task) => {
        const name = task.label || task.prompt || task.id;
        return (
          <li key={task.id}>
            <div className="flex items-center gap-2.5 rounded-xl pr-1 hover:bg-(--k-glass-hover)">
              <PlainButton
                aria-expanded={open === task.id}
                aria-label={t("chat.agentWork.output", { name })}
                onClick={() => setOpen(open === task.id ? null : task.id)}
                className="grid h-[38px] min-w-0 flex-1 cursor-pointer grid-cols-[16px_minmax(0,1fr)_auto] items-center gap-2.5 rounded-xl pl-2.5 text-left text-[13.5px] text-text-tertiary outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring focus-visible:ring-inset"
              >
                <span className="flex justify-center"><AgentStateIcon status={task.status} /></span>
                <span className="truncate text-text-primary">{name}</span>
                <TaskTime task={task} />
              </PlainButton>
              {task.status === "running" && <StopButton task={task} name={name} />}
            </div>
            {open === task.id && <Output task={task} />}
          </li>
        );
      })}
    </ul>
  );
}
