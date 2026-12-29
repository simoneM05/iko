import { useEffect, useMemo, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import type { SessionAction, SessionMeta } from "@thock/ipc";
import { sessionTitle } from "@thock/ipc/session-title";
import type { AiChatRepo, AiChatRepoSection, AiChatThread } from "@thock/chat/components/application/ai-chat/sidebar-types";
import { sessionKey, useChatStore } from "@thock/chat/features/chat/store";
import { PlainButton } from "@thock/ui/components/base/buttons/plain-button";
import { kx } from "@thock/ui/kit/primitives";
import { PickBox } from "@thock/workbench/features/select/PickBox";
import { selectionId, useChatSelection } from "@thock/workbench/features/select/selection";
import { SelectionBar } from "@thock/workbench/features/select/SelectionBar";

/** Choosing many conversations in the project list, to delete or archive them
 *  together. What is chosen lives in the store: folding the list keeps it. */

/** One not sent yet has no file: there is nothing to delete or archive. */
const choosable = (thread: AiChatThread) => thread.id != null && !thread.isDraft;

/** The rows a person sees, in their order: what Shift+click goes through. */
const rowsInSight = (list: HTMLElement) =>
  [...list.querySelectorAll<HTMLElement>("[data-nav-row=conversation][role=checkbox]:not([aria-disabled=true])")]
    .filter((row) => !row.closest("[inert]"))
    .map((row) => row.dataset.threadId!);

export function pickRow(row: HTMLElement, id: string, range: boolean) {
  const { extend, toggle } = useChatSelection.getState();
  const list = range && row.closest<HTMLElement>("nav");
  if (list) extend(rowsInSight(list), id);
  else toggle(id);
}

/** Whether a row is chosen; null while nothing is being chosen. */
export function usePicked(thread: AiChatThread): boolean | "no" | null {
  return useChatSelection((s) => (!s.on ? null : !choosable(thread) ? "no" : s.picked.has(thread.id!)));
}

/** Esc leaves, unless it is meant for something else in front. */
export function useLeaveOnEscape(list: RefObject<HTMLElement | null>) {
  const on = useChatSelection((s) => s.on);
  useEffect(() => {
    if (!on) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if (event.target !== document.body && !list.current?.contains(event.target as Node)) return;
      event.preventDefault();
      useChatSelection.getState().leave();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [on, list]);
}

/** At the end of a project's row: all of its conversations, those under "show
 *  more" too. A worktree has its own. */
export function PickProject({ repo }: { repo: AiChatRepo }) {
  const { t } = useTranslation();
  const picked = useChatSelection((s) => s.picked);
  const running = useChatSelection((s) => s.run !== null);
  const ids = repo.threads.filter(choosable).map((thread) => thread.id!);
  if (ids.length === 0) return null;
  const chosen = ids.filter((id) => picked.has(id)).length;
  const all = chosen === ids.length;
  return (
    <PlainButton
      role="checkbox"
      aria-checked={all ? true : chosen > 0 ? "mixed" : false}
      aria-label={t("chat.select.allOf", { count: ids.length, project: repo.label })}
      aria-disabled={running || undefined}
      onClick={() => useChatSelection.getState().set(ids, !all)}
      className="flex h-full shrink-0 cursor-pointer items-center gap-2 rounded-md pr-2.5 pl-2 text-small text-fg-3 tabular-nums hover:text-fg-1 aria-disabled:cursor-default"
    >
      {chosen}/{ids.length}
      <PickBox picked={all ? true : chosen > 0 ? "mixed" : false} />
    </PlainButton>
  );
}

function projectNames(sections: AiChatRepoSection[]): Map<string, string> {
  const names = new Map<string, string>();
  const visit = (repo: AiChatRepo, parent?: string) => {
    const name = parent ? `${parent} / ${repo.label}` : repo.label;
    for (const thread of repo.threads) if (thread.id) names.set(thread.id, name);
    repo.worktrees?.forEach((worktree) => visit(worktree, repo.label));
  };
  sections.forEach((section) => section.repos.forEach((repo) => visit(repo)));
  return names;
}

export function ChosenBar({ sections, className }: { sections: AiChatRepoSection[]; className?: string }) {
  const selection = useChatSelection();
  if (!selection.on && !selection.run && !selection.result) return null;
  return <Bar sections={sections} className={className} />;
}

function Bar({ sections, className }: { sections: AiChatRepoSection[]; className?: string }) {
  const { t } = useTranslation();
  const selection = useChatSelection();
  const sessions = useChatStore((s) => s.sessions);
  const active = useChatStore((s) => s.active && `${s.active.engine}/${s.active.sessionId}`);
  const names = useMemo(() => projectNames(sections), [sections]);
  // The one on screen goes last: until then the window has no reason to move.
  const chosen = useMemo(() => {
    const list = sessions.filter((session) => selection.picked.has(selectionId(session)));
    return [...list.filter((session) => selectionId(session) !== active), ...list.filter((session) => selectionId(session) === active)];
  }, [sessions, selection.picked, active]);

  const act = (action: SessionAction, picked: readonly SessionMeta[]) => {
    const { forgetDeletedSession, forgetArchivedSession } = useChatStore.getState();
    void selection.carryOut({
      action,
      sessions: picked,
      name: (session) => sessionTitle(session, t("chat.untitledSession")),
      // It may have started after it was chosen.
      refuse: (session) =>
        useChatStore.getState().streamingByKey[sessionKey(session.engine, session.sessionId, session.workspacePath)] ? "THOCK_SESSION_WORKING" : null,
      onDone: (session) => (action === "delete" ? forgetDeletedSession(session.engine, session.sessionId) : forgetArchivedSession(session)),
    });
  };
  return (
    <SelectionBar
      selection={selection}
      sessions={chosen}
      projectOf={(session) => names.get(selectionId(session)) ?? session.workspacePath.split(/[\\/]/).pop() ?? session.workspacePath}
      other="archive"
      onAct={act}
      className={kx("k-enter mx-2 mb-1 shrink-0 rounded-md bg-hover p-2.5", className)}
    />
  );
}
