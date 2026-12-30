import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { errorText } from "@thock/ipc/errors";
import { Button, Icon } from "@thock/ui/kit/primitives";
import { answerRequest, useAgentRequests, type AgentRequest } from "@thock/workbench/features/agent-requests";
import { useSites } from "@thock/workbench/features/site/store";
import { focusWorkbenchComposer } from "@thock/workbench/session";
import { useChatStore } from "../store";
import { sessionKey, type ActiveSession } from "../store/persistence";

const keyOf = (session: ActiveSession | null) => (session ? sessionKey(session.engine, session.sessionId, session.workspacePath) : "");
const lastPart = (path: string) => path.split(/[\\/]/).filter(Boolean).at(-1) ?? path;

/** A click this soon was meant for what was there before the question. */
const TOO_SOON_MS = 500;

/** What an agent needs the user for (`agent-requests.ts`), over the message
 *  field of the conversation in front: one at a time, the oldest first. */
export function AgentRequests({ session }: { session: ActiveSession | null }) {
  const { t } = useTranslation();
  const inFront = useChatStore((s) => keyOf(s.active) === keyOf(session));
  // The Browser panel, on the pages of that project, asks by itself.
  const browsed = useSites((s) => s.shown);
  const open = useAgentRequests((s) => s.open).filter((each) => each.wanted.kind !== "site" || each.project !== browsed);
  const request = inFront ? open.at(0) : undefined;
  const words = request && wordsOf(request, t);
  const project = request && request.project !== session?.workspacePath ? lastPart(request.project) : null;
  const ask = words && [words.ask, project && request.wanted.kind !== "show" && t("chat.agentAsk.from", { project })].filter(Boolean).join(" ");
  return (
    <>
      {/* There before its text, or a screen reader does not say it. */}
      <p aria-live="polite" className="sr-only">{words && `${ask} ${words.note}`}</p>
      {request && words && ask && <Question key={request.id} id={request.id} {...words} ask={ask} others={open.length - 1} />}
    </>
  );
}

interface Words {
  ask: string;
  note: string;
  /** The whole path or address, for who points at the question. */
  whole?: string;
  yes: string;
  no: string;
}

function wordsOf({ project, wanted }: AgentRequest, t: (key: string, values?: Record<string, string>) => string): Words {
  const allow = { yes: t("site.readYes"), no: t("site.readNo") };
  const later = t("chat.agentAsk.notNow");
  switch (wanted.kind) {
    case "switch":
      return { ask: t(`chat.agentAsk.${wanted.uses ? "useOff" : "readOff"}`), note: t("chat.agentAsk.offNote"), yes: t("chat.agentAsk.turnOn"), no: later };
    case "site": {
      const how = wanted.uses ? "use" : "read";
      return { ask: t(`site.${how}Ask`, { site: wanted.site }), note: t(`site.${how}Note`), ...allow };
    }
    case "file": {
      const how = wanted.publish ? "publish" : "open";
      return { ask: t(`chat.agentAsk.${how}File`, { path: wanted.path }), note: t(`chat.agentAsk.${how}FileNote`), whole: wanted.path, ...allow };
    }
    case "show": {
      const name = wanted.what === "panel" ? t(`chat.agentAsk.panel.${wanted.name}`) : wanted.what === "file" ? lastPart(wanted.name) : wanted.name;
      return { ask: t("chat.agentAsk.show", { project: lastPart(project), name }), note: "", whole: wanted.name, yes: t("chat.agentAsk.open"), no: later };
    }
  }
}

function Question({ id, ask, note, whole, yes, no, others }: Words & { id: string; others: number }) {
  const { t } = useTranslation();
  const since = useRef(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    since.current = Date.now();
  }, []);
  const answer = async (allowed: boolean) => {
    if (busy || Date.now() - since.current < TOO_SOON_MS) return;
    setBusy(true);
    setError(null);
    try {
      await answerRequest(id, allowed);
      focusWorkbenchComposer();
    } catch (cause) {
      setError(errorText(cause));
      setBusy(false);
    }
  };
  return (
    <div role="group" aria-label={ask} className="k-enter mb-2 flex flex-wrap items-center gap-2 rounded-[14px] bg-(--k-glass-hover) py-2 pr-2 pl-3 text-ui">
      <Icon name="agent" size="inline" />
      <div className="min-w-40 flex-1">
        <p title={whole} className="[overflow-wrap:anywhere]">
          {ask} <span className="text-muted-foreground">{note}</span>
        </p>
        {error && <p role="alert" className="text-text-error-primary">{error}</p>}
      </div>
      {others > 0 && <span className="k-tnum text-small text-muted-foreground">{t("chat.agentAsk.more", { count: others })}</span>}
      <Button size="sm" variant="ghost" onClick={() => void answer(false)}>{no}</Button>
      <Button size="sm" onClick={() => void answer(true)}>{yes}</Button>
    </div>
  );
}
