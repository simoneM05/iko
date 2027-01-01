import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { useReducedMotion } from "motion/react";
import type { Message } from "@thock/ipc";
import { Collapsible } from "@thock/ui/components/application/collapsible/collapsible";
import { Button, Icon, kx } from "@thock/ui/kit/primitives";
import { arrivalOf, arrivalPreview, type Arrival } from "../arrivals";
import { ChatMarkdown } from "./ChatMarkdown";

const ICON = { chat: "conversation", kitsubi: "check", agent: "agent", agent_message: "agent", command: "toolRun", monitor: "preview", other: "reminder" } as const;

/** Who writes or what ended, in one sentence. */
function titleKey({ kind, status }: Arrival, named: boolean): string {
  const how = status === "failed" ? "Failed" : status === "stopped" ? "Stopped" : "Done";
  const what = kind === "agent" ? `agent${how}`
    : kind === "command" ? `command${how}`
      : kind === "monitor" ? (status ? "monitorDone" : "monitor")
        : kind === "agent_message" ? "agentMessage"
          : kind;
  return kind === "other" ? "chat.arrived.other" : `chat.arrived.${named ? "named" : "unnamed"}.${what}`;
}

/** Something that came in from outside: who or what in the first words, what
 *  it says beside them, the rest under them. `taskName`: what the task was
 *  started for, when the arrival does not say. */
export function ArrivalLine({ message, time, taskName, searched = false, workspacePath, onOpenChat }: {
  message: Message;
  time: string | null;
  taskName?: string;
  /** A search stopped on it: what it found is in the open part. */
  searched?: boolean;
  workspacePath: string;
  /** Goes to the chat that wrote it, when it is known. */
  onOpenChat?: () => void;
}) {
  const { t } = useTranslation();
  const seconds = useReducedMotion() ? 0 : 0.2;
  const [chosen, setChosen] = useState<boolean | null>(null);
  const [wasSearched, setWasSearched] = useState(searched);
  if (wasSearched !== searched) {
    setWasSearched(searched);
    if (searched) setChosen(null);
  }
  const body = useId();
  const arrival = arrivalOf(message);
  const name = arrival.name ?? taskName;
  const failed = arrival.status === "failed";
  const what = arrivalPreview(arrival, message.text)
    || (failed && arrival.code != null ? t("chat.arrived.exit", { code: arrival.code }) : "");
  const written = arrival.kind === "command" || arrival.kind === "monitor";
  const opens = message.text.trim() !== "" && (written || arrival.kind === "chat" || message.text.trim() !== what);
  const open = opens && (chosen ?? searched);
  // Drawn from the first time it is asked for: a report can be long.
  const [asked, setAsked] = useState(open);
  if (open && !asked) setAsked(true);
  const icon = arrival.status === "completed" ? "check" : ICON[arrival.kind] ?? ICON.other;
  const tone = failed ? "text-text-error-primary" : "text-fg-1";
  const line = (
    <>
      <Icon name={icon} className={tone} />
      <span className="max-w-[70%] shrink-0 truncate font-medium">{t(titleKey(arrival, Boolean(name)), { name })}</span>
      <span className={kx("min-w-0 flex-1 truncate transition-opacity", failed ? "text-text-error-primary" : "text-fg-3", open && "opacity-0")}>{what}</span>
      {time && <time className="k-tnum shrink-0 text-small text-fg-3">{time}</time>}
      {opens && <Icon name="collapse" size="inline" className={kx("shrink-0 transition-transform duration-150", open && "rotate-180")} />}
    </>
  );
  const box = "flex min-h-10.5 w-full items-center gap-2.5 rounded-[14px] px-3.5 text-left text-ui text-fg-1";
  return (
    <div data-testid="arrival" data-kind={arrival.kind} data-status={arrival.status} className="my-0.5 rounded-[14px] bg-(--k-tray-bg)">
      {opens ? (
        <button
          type="button"
          aria-expanded={open}
          aria-controls={body}
          onClick={() => setChosen(!open)}
          className={kx(box, "cursor-pointer outline-none transition-colors duration-(--k-dur-instant) hover:bg-(--k-tray-hover) focus-visible:ring-2 focus-visible:ring-ring/60")}
        >
          {line}
        </button>
      ) : <div className={box}>{line}</div>}
      {opens && (
        <Collapsible open={open} seconds={seconds}>
          <div id={body} className="k-thin-scroll max-h-[50vh] overflow-y-auto pt-0.5 pr-4 pb-3.5 pl-10 [&_.prose-chat]:text-ui! [&_.prose-chat]:leading-5.5!">
            {asked && (written
              ? <pre className="font-mono text-small whitespace-pre-wrap text-fg-1 [overflow-wrap:anywhere]">{message.text}</pre>
              : <ChatMarkdown text={message.text} workspacePath={workspacePath} />)}
            {arrival.kind === "chat" && (
              <div className="mt-2 flex items-center gap-2 text-small text-fg-3">
                <p>{t("chat.arrived.notYou")}</p>
                {onOpenChat && <Button size="sm" variant="ghost" onClick={onOpenChat}>{t("chat.arrived.openChat")}</Button>}
              </div>
            )}
          </div>
        </Collapsible>
      )}
    </div>
  );
}
