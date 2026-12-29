import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { ConfirmDialog } from "@thock/ui/components/dialogs";
import { Button, IconButton, kx } from "@thock/ui/kit/primitives";
import type { SessionAction, SessionMeta } from "@thock/ipc";
import type { Selection } from "./selection";

/** How long "48 deleted" stays when there is nothing else to say. */
const RESULT_MS = 6000;

/** What is chosen and what to do with it, then how it is going and how it went. */
export function SelectionBar({ selection, sessions, projectOf, other, onAct, className }: {
  selection: Selection;
  /** The chosen conversations that still exist. */
  sessions: readonly SessionMeta[];
  projectOf: (session: SessionMeta) => string;
  /** What can be done besides deleting. */
  other: Exclude<SessionAction, "delete">;
  onAct: (action: SessionAction, sessions: readonly SessionMeta[]) => void;
  className?: string;
}) {
  const { t } = useTranslation();
  /** The very conversations the question is about. */
  const [asking, setAsking] = useState<readonly SessionMeta[] | null>(null);
  const { on, run, result, dismiss } = selection;
  const clean = result !== null && result.notDone.length === 0 && !result.stopped;
  useEffect(() => {
    if (!clean) return;
    const timer = window.setTimeout(dismiss, RESULT_MS);
    return () => window.clearTimeout(timer);
  }, [clean, dismiss]);

  if (!on && !run && !result) return null;
  const count = sessions.length;
  return (
    <section aria-label={t("chat.select.bar")} className={kx("flex flex-col gap-2 text-small text-fg-2", className)}>
      {run ? (
        <>
          <div className="flex items-center gap-2">
            <span role="status" className="min-w-0 flex-1 text-fg-1 tabular-nums">
              {t(`chat.select.running.${run.action}`, { done: run.done, total: run.total })}
            </span>
            <Button size="sm" disabled={run.stopping} onClick={selection.stop}>
              {t(run.stopping ? "chat.select.stopping" : "chat.select.stop")}
            </Button>
          </div>
          <div
            role="progressbar"
            aria-label={t("chat.select.progress")}
            aria-valuemin={0}
            aria-valuemax={run.total}
            aria-valuenow={run.done}
            className="h-1 overflow-hidden rounded-full bg-hover"
          >
            <div
              className="h-full origin-left bg-fg-2 transition-transform duration-(--k-dur-base) ease-(--k-ease)"
              style={{ transform: `scaleX(${run.done / run.total})` }}
            />
          </div>
          {run.action === "delete" && <p className="text-fg-3">{t("chat.select.gone")}</p>}
        </>
      ) : (
        <>
          {result && (
            <div className="flex items-start gap-2">
              <div className="min-w-0 flex-1">
                <p role="status" className="text-fg-1">
                  {t(`chat.select.done.${result.action}`, { count: result.done })}
                  {result.notDone.length > 0 && `, ${t("chat.select.notDone", { count: result.notDone.length })}`}
                  {result.stopped && `. ${t("chat.select.stopped")}`}
                </p>
                {result.notDone.length > 0 && (
                  <ul className="mt-1 flex max-h-32 flex-col gap-1 overflow-y-auto">
                    {result.notDone.map((item) => (
                      <li key={item.id} className="wrap-anywhere">
                        <span className="text-fg-1">{item.name}</span>: {item.reason}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <IconButton icon="close" size="sm" label={t("chat.select.close")} onClick={dismiss} />
            </div>
          )}
          {on && (
            <>
              <p aria-live="polite" className="text-fg-1 tabular-nums">{t("chat.select.count", { count })}</p>
              <div className="flex flex-wrap items-center gap-1.5">
                <Button size="sm" variant="danger" disabled={count === 0} onClick={() => setAsking(sessions)}>
                  {t("chat.select.delete")}
                </Button>
                <Button size="sm" disabled={count === 0} onClick={() => onAct(other, sessions)}>
                  {t(`chat.select.${other}`)}
                </Button>
                <Button size="sm" variant="ghost" onClick={selection.leave}>{t("common.cancel")}</Button>
              </div>
            </>
          )}
        </>
      )}
      {asking && (
        <AskDelete
          sessions={asking}
          projectOf={projectOf}
          onCancel={() => setAsking(null)}
          onConfirm={() => {
            setAsking(null);
            onAct("delete", asking);
          }}
        />
      )}
    </section>
  );
}

function AskDelete({ sessions, projectOf, onConfirm, onCancel }: {
  sessions: readonly SessionMeta[];
  projectOf: (session: SessionMeta) => string;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  const projects = new Map<string, number>();
  for (const session of sessions) {
    const name = projectOf(session);
    projects.set(name, (projects.get(name) ?? 0) + 1);
  }
  const pinned = sessions.filter((session) => session.pinned).length;
  return (
    <ConfirmDialog
      danger
      // Many files at once: a second Enter must not answer.
      initialFocus="none"
      message={t("chat.select.ask", { count: sessions.length })}
      confirmLabel={t("chat.select.askYes", { count: sessions.length })}
      onConfirm={onConfirm}
      onCancel={onCancel}
    >
      <ul className="mt-3 flex max-h-40 flex-col gap-1 overflow-y-auto text-small text-fg-2">
        {[...projects].map(([name, count]) => (
          <li key={name} className="flex gap-3">
            <span className="min-w-0 flex-1 truncate" title={name}>{name}</span>
            <span className="shrink-0 tabular-nums">{count}</span>
          </li>
        ))}
      </ul>
      <p className="mt-3 text-small text-fg-2">
        {pinned > 0 && `${t("chat.select.askPinned", { count: pinned })} `}
        {t("chat.select.askFiles")}
      </p>
    </ConfirmDialog>
  );
}
