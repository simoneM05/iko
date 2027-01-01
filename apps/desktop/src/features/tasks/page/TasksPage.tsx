import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { tasksIpc, type Task } from "@thock/ipc/tasks";
import { PanelPage } from "@thock/ui/kit/panel-page";
import { kx } from "@thock/ui/kit/primitives";
import { localDay } from "../due";
import { useTasks } from "../store";
import { TrayOffer } from "../TrayOffer";
import { AddRow } from "./AddRow";
import { dayOf, inputOf, isOverdue, moveTo, pageGroups, placeOf, type Place } from "./groups";
import { TaskDialog } from "./TaskDialog";
import { TaskRow, type RowLook } from "./TaskRow";
import { UndoToast, type Undoable } from "./UndoToast";
import { useDayDrag } from "./use-day-drag";

/** The day in tasks: Today on its sheet, with what was done under it, then
 *  Tomorrow and Later. The list is the one of the computer's bar and of
 *  `kitsubi --tasks`: it is read again when the page opens and when the window
 *  gets the focus. */
export function TasksPage({ onClose, onOpenIssue }: {
  onClose: () => void;
  onOpenIssue?: (issue: { workspacePath: string; number: number }) => void;
}) {
  const { t, i18n } = useTranslation();
  const { items, error, load, run } = useTasks();
  const [now, setNow] = useState(() => new Date());
  /** `turn`: every opening starts with fresh fields. */
  const [shown, setShown] = useState<{ task: Task; open: boolean; turn: number } | null>(null);
  const [toast, setToast] = useState<Undoable | null>(null);
  const page = useRef<HTMLDivElement>(null);
  const turns = useRef(0);

  useEffect(() => {
    const read = () => {
      setNow(new Date());
      void load();
    };
    read();
    window.addEventListener("focus", read);
    // Only moves rows between the days; nothing is read.
    const clock = setInterval(() => setNow(new Date()), 30_000);
    return () => {
      window.removeEventListener("focus", read);
      clearInterval(clock);
    };
  }, [load]);

  const groups = useMemo(() => pageGroups(items ?? [], now), [items, now]);

  const offerUndo = (text: string, undo: () => Promise<unknown>) =>
    setToast({ id: ++turns.current, text, undo: () => void run(undo) });
  const dropToast = useCallback(() => setToast(null), []);

  const setDone = async (task: Task, done: boolean) => {
    const saved = await run(() => tasksIpc.setDone(task.id, done));
    if (saved && done) offerUndo(t("views.tasks.wasDone"), () => tasksIpc.setDone(task.id, false));
    if (saved && !done) setToast(null);
    return saved;
  };

  /** From its row: the row moves away, so the focus goes to the one in its place. */
  const check = async (task: Task, done: boolean) => {
    const opens = () => [...(page.current?.querySelectorAll<HTMLElement>("[data-task-open]") ?? [])];
    const row = page.current?.querySelector(`[data-task-row="${task.id}"]`);
    const at = row?.contains(document.activeElement) ? opens().findIndex((button) => row.contains(button)) : -1;
    if (!(await setDone(task, done)) || at < 0 || document.activeElement !== document.body) return;
    const left = opens();
    left[Math.min(at, left.length - 1)]?.focus();
  };

  const remove = async (task: Task) => {
    const removed = await run(() => tasksIpc.remove(task.id));
    if (removed) offerUndo(t("views.tasks.wasRemoved"), () => tasksIpc.restore(task));
    return removed;
  };

  const drag = useDayDrag((task, place) => {
    const done = task.doneAt !== null;
    // Back from the done ones, an old day would make it overdue.
    const stays = placeOf(task, now) === place && !(done && isOverdue(task, now));
    if (stays && !done) return;
    void run(async () => {
      if (!stays) await tasksIpc.update(task.id, inputOf(task, moveTo(task, place, now)));
      if (done) await tasksIpc.setDone(task.id, false);
    });
  });

  const closeDialog = useCallback(() => setShown((s) => s && { ...s, open: false }), []);

  const list = (tasks: Task[], look: RowLook) =>
    tasks.length > 0 && (
      <ul role="list">
        {tasks.map((task) => (
          <li key={task.id} className="k-enter">
            <TaskRow
              task={task}
              look={look}
              now={now}
              held={drag.held === task.id}
              onDone={(done) => void check(task, done)}
              onOpen={() => setShown({ task, open: true, turn: ++turns.current })}
              onPointerDown={(event) => drag.onPointerDown(event, task)}
            />
          </li>
        ))}
      </ul>
    );

  const date = (add: number) => {
    const [year = 0, month = 1, day = 1] = localDay(now, add).split("-").map(Number);
    return new Date(year, month - 1, day).toLocaleDateString(i18n.language, { weekday: "long", day: "numeric", month: "long" });
  };

  const group = (place: Place, day: string | null, after?: ReactNode) => {
    const big = place === "today";
    const name = t(`views.tasks.${place}`);
    return (
      <section
        aria-label={name}
        data-task-place={place}
        className={kx(
          "transition-colors duration-(--k-dur-base)",
          big
            ? "k-thin-scroll rounded-[18px] px-2 pt-[18px] pb-3.5 shadow-[inset_0_1px_rgb(255_255_255/0.05)] @min-[680px]:overflow-y-auto @min-[680px]:px-6 @min-[680px]:pt-[26px] @min-[680px]:pb-7"
            : "rounded-[14px]",
          drag.over !== place
            ? big && "bg-panel-sheet"
            : big
              ? "bg-[color-mix(in_oklab,var(--k-panel-sheet)_95%,var(--k-fg-1))]"
              : "bg-hover",
        )}
      >
        <h2
          className={
            big
              ? "px-3 pb-2.5 text-[22px] leading-7 font-semibold tracking-[-0.025em] text-fg-1 @min-[680px]:pb-4 @min-[680px]:text-[27px] @min-[680px]:leading-[34px]"
              : "px-3.5 py-1.5 text-[14px] leading-5 font-semibold text-fg-1"
          }
        >
          {name}
          {day && (
            <small
              className={kx(
                "font-normal tracking-normal text-panel-dim",
                big ? "block text-[14px] leading-5 @min-[680px]:ml-3 @min-[680px]:inline @min-[680px]:text-[15px]" : "ml-[9px] text-[14px]",
              )}
            >
              {day}
            </small>
          )}
        </h2>
        {list(groups[place], big ? "today" : "side")}
        {big && items && groups.today.length === 0 && <p className="px-3 pt-1.5 pb-2.5 text-[15px] text-panel-dim">{t("views.tasks.nothingToday")}</p>}
        <AddRow
          group={name}
          big={big}
          onAdd={(text) => run(() => tasksIpc.add({ text, dueDay: dayOf(place, new Date()), dueTime: null, remindBefore: null }))}
        />
        {after}
      </section>
    );
  };

  return (
    <PanelPage title={t("views.tasks.title")} onClose={onClose} className="relative @container pt-3">
      {error && !shown?.open && <p role="alert" className="shrink-0 px-3 pb-2 text-ui text-error">{error}</p>}
      <div
        ref={page}
        className="k-thin-scroll grid min-h-0 flex-1 content-start gap-3 overflow-y-auto pb-4 @min-[680px]:grid-cols-[minmax(0,1fr)_290px] @min-[680px]:grid-rows-[minmax(0,1fr)] @min-[680px]:content-stretch @min-[680px]:gap-2 @min-[680px]:overflow-hidden @min-[980px]:grid-cols-[minmax(0,1fr)_340px]"
      >
        {group(
          "today",
          date(0),
          groups.done.length > 0 && (
            <section aria-label={t("views.tasks.doneList")} data-task-place="done" className="mt-5 border-t pt-4">
              <h3 className="mb-1 px-3 text-[13px] leading-5 font-medium text-panel-dim">{t("views.tasks.doneList")}</h3>
              {list(groups.done, "done")}
            </section>
          ),
        )}
        <div className="grid min-h-0 content-start gap-[26px] pt-1.5 @min-[680px]:overflow-y-auto @min-[680px]:py-3.5">
          {group("tomorrow", date(1))}
          {group("later", null)}
          <div className="overflow-hidden rounded-[14px] bg-hover empty:hidden [&>*]:border-t-0"><TrayOffer /></div>
        </div>
      </div>
      {drag.layer}
      <UndoToast toast={toast} onGone={dropToast} />
      {shown && (
        <TaskDialog
          key={shown.turn}
          task={items?.find((task) => task.id === shown.task.id) ?? (items ? null : shown.task)}
          open={shown.open}
          now={now}
          onClose={closeDialog}
          onDone={setDone}
          onRemove={remove}
          onOpenIssue={onOpenIssue && (({ workspacePath, number }) => onOpenIssue({ workspacePath, number }))}
        />
      )}
    </PanelPage>
  );
}
