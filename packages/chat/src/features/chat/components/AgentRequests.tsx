import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { errorText } from "@thock/ipc/errors";
import { Button, Icon } from "@thock/ui/kit/primitives";
import { answerRequest, dropOffers, useAgentRequests } from "@thock/workbench/features/agent-requests";
import { activeTab, tabsOf, useSites } from "@thock/workbench/features/site/store";
import { focusWorkbenchComposer } from "@thock/workbench/session";
import { lastPart, wordsOf, type Words } from "../agent-request-words";
import { useChatStore } from "../store";
import { sessionKey, type ActiveSession } from "../store/persistence";

const keyOf = (session: ActiveSession | null) => (session ? sessionKey(session.engine, session.sessionId, session.workspacePath) : "");

const siteIn = (project: string, url: string | null | undefined) => (url ? `${new URL(url).origin} ${project}` : null);

/** A click this soon was meant for what was there before the question. */
const TOO_SOON_MS = 500;

/** What an agent needs the user for (`agent-requests.ts`), over the message
 *  field of the conversation in front: one at a time, the oldest first. */
export function AgentRequests({ session }: { session: ActiveSession | null }) {
  const { t } = useTranslation();
  const inFront = useChatStore((s) => keyOf(s.active) === keyOf(session));
  // The Browser panel asks by itself for the page it shows, and for no other.
  const browsed = useSites((s) => (s.shown === null ? null : siteIn(s.shown, activeTab(tabsOf(s, s.shown))?.url)));
  const all = useAgentRequests((s) => s.open).filter((each) => each.wanted.kind !== "site" || siteIn(each.project, each.wanted.site) !== browsed);
  // An agent waits for a yes; what it only wants to show can wait.
  const open = [...all.filter((each) => each.wanted.kind !== "show"), ...all.filter((each) => each.wanted.kind === "show")];
  const here = session?.workspacePath;
  useEffect(() => {
    if (inFront && here) dropOffers(here);
  }, [inFront, here]);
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

function Question({ id, ask, note, whole, yes, always, no, others }: Words & { id: string; others: number }) {
  const { t } = useTranslation();
  const since = useRef(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    since.current = Date.now();
  }, []);
  const answer = async (said: boolean | "always") => {
    if (busy || Date.now() - since.current < TOO_SOON_MS) return;
    setBusy(true);
    setError(null);
    try {
      await answerRequest(id, said);
      focusWorkbenchComposer();
    } catch (cause) {
      setError(errorText(cause));
      setBusy(false);
    }
  };
  return (
    <div role="group" aria-label={ask} className="k-enter mb-2 flex flex-wrap items-center gap-2 rounded-[14px] bg-(--k-glass-hover) py-2 pr-2 pl-3 text-ui">
      <Icon name="agent" size="inline" />
      {/* A long path must not push the message field away. */}
      <div className="max-h-32 min-w-56 flex-1 overflow-y-auto">
        <p title={whole} className="[overflow-wrap:anywhere]">
          {ask} <span className="text-muted-foreground">{note}</span>
        </p>
        {error && <p role="alert" className="text-text-error-primary">{error}</p>}
      </div>
      {/* Together, or a narrow window puts one answer on another line. */}
      <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
        {others > 0 && <span className="k-tnum text-small text-muted-foreground">{t("chat.agentAsk.more", { count: others })}</span>}
        <Button size="sm" variant="ghost" onClick={() => void answer(false)}>{no}</Button>
        <Button size="sm" variant={always ? "ghost" : undefined} onClick={() => void answer(true)}>{yes}</Button>
        {always && <Button size="sm" onClick={() => void answer("always")}>{always}</Button>}
      </div>
    </div>
  );
}
