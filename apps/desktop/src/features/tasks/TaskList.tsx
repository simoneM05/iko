import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { tasksIpc, type Task } from "@thock/ipc/tasks";
import { Checkbox } from "@thock/ui/components/base/checkbox/checkbox";
import { PlainButton } from "@thock/ui/components/base/buttons/plain-button";
import { ConfirmDialog } from "@thock/ui/components/dialogs";
import { PanelTools } from "@thock/ui/kit/glass-panel";
import { Icon, IconButton, kx } from "@thock/ui/kit/primitives";
import { groupTasks, OPEN_GROUPS, whenText, type TaskGroup } from "./due";
import { useTasks } from "./store";
import { TaskForm } from "./TaskForm";

/** Tasks and reminders: a line to add one, the open ones by day, the done ones
 *  folded. The same in the panel of the window and in the one of the computer's
 *  bar, and `kitsubi --tasks` can change the list too: it is read again when it
 *  opens and when the window gets the focus. */
export function TaskList() {
  const { t } = useTranslation();
  const { items, error, load, run } = useTasks();
  const [now, setNow] = useState(() => new Date());
  const [editing, setEditing] = useState<number | null>(null);
  const [removing, setRemoving] = useState<Task | null>(null);
  const [showDone, setShowDone] = useState(false);

  useEffect(() => {
    const read = () => {
      setNow(new Date());
      void load();
    };
    read();
    window.addEventListener("focus", read);
    // Only moves rows between Today and Overdue; nothing is read.
    const clock = setInterval(() => setNow(new Date()), 30_000);
    return () => {
      window.removeEventListener("focus", read);
      clearInterval(clock);
    };
  }, [load]);

  const groups = useMemo(() => groupTasks(items ?? [], now), [items, now]);
  const row = (task: Task, group: TaskGroup) => (
    <li key={task.id} className="k-enter">
      {editing === task.id ? (
        <TaskForm
          task={task}
          onCancel={() => setEditing(null)}
          onSubmit={async (input) => {
            const saved = await run(() => tasksIpc.update(task.id, input));
            if (saved) setEditing(null);
            return saved;
          }}
        />
      ) : (
        <TaskRow
          task={task}
          group={group}
          now={now}
          onDone={(done) => void run(() => tasksIpc.setDone(task.id, done))}
          onEdit={() => setEditing(task.id)}
          onRemove={() => setRemoving(task)}
        />
      )}
    </li>
  );

  return (
    <>
      <div data-panel-grab className="flex shrink-0 items-start gap-1 p-2">
        <div className="min-w-0 flex-1"><TaskForm onSubmit={(input) => run(() => tasksIpc.add(input))} /></div>
        <PanelTools />
      </div>
      <div className="k-thin-scroll min-h-0 flex-1 overflow-y-auto px-2 pb-2">
        {error && <p role="alert" className="px-2.5 pb-2 text-error">{error}</p>}
        {items && items.length === groups.done.length && (
          <p className="flex h-9 items-center px-2.5 text-muted-foreground">{t("views.tasks.emptyTitle")}</p>
        )}
        <ul role="list">{OPEN_GROUPS.flatMap((group) => groups[group].map((task) => row(task, group)))}</ul>
        {groups.done.length > 0 && (
          <>
            <PlainButton
              aria-expanded={showDone}
              onClick={() => setShowDone(!showDone)}
              className="flex h-8 w-full items-center gap-2.5 rounded-[11px] px-2.5 text-left text-muted-foreground hover:bg-(--k-glass-hover)"
            >
              <Icon name="expand" className={kx("transition-transform duration-(--k-dur-base)", showDone && "rotate-90")} />
              <span className="flex-1">{t("views.tasks.done")}</span>
              <span className="k-tnum">{groups.done.length}</span>
            </PlainButton>
            {showDone && <ul role="list">{groups.done.map((task) => row(task, "done"))}</ul>}
          </>
        )}
      </div>
      {removing && (
        <ConfirmDialog
          danger
          message={t("views.tasks.confirmRemove", { text: removing.text })}
          confirmLabel={t("common.delete")}
          onCancel={() => setRemoving(null)}
          onConfirm={() => {
            void run(() => tasksIpc.remove(removing.id));
            setRemoving(null);
          }}
        />
      )}
    </>
  );
}

function TaskRow({ task, group, now, onDone, onEdit, onRemove }: {
  task: Task;
  group: TaskGroup;
  now: Date;
  onDone: (done: boolean) => void;
  onEdit: () => void;
  onRemove: () => void;
}) {
  const { t, i18n } = useTranslation();
  const done = group === "done";
  const when = whenText(task, now, i18n.language, { today: t("views.tasks.today"), tomorrow: t("views.tasks.tomorrow") });
  return (
    <div className="group flex min-h-9 items-center gap-2.5 rounded-[11px] px-2.5 py-1 hover:bg-(--k-glass-hover)">
      <Checkbox className="[&>button]:rounded-full" isSelected={done} onChange={onDone} aria-label={t("views.tasks.markDone", { text: task.text })} />
      <span title={task.text} className={kx("line-clamp-2 min-w-0 flex-1 break-words", done && "text-muted-foreground line-through")}>{task.text}</span>
      {/* The time gives its place to the actions. */}
      <span className={kx("k-tnum flex shrink-0 items-center gap-1.5 text-small group-focus-within:hidden group-hover:hidden", group === "overdue" ? "text-error" : "text-muted-foreground")}>
        {task.remindBefore !== null && !done && <Icon name="reminder" size="inline" label={t("views.tasks.reminder")} />}
        {when}
      </span>
      <span className="hidden shrink-0 group-focus-within:flex group-hover:flex">
        <IconButton icon="edit" size="sm" label={t("views.tasks.edit")} onClick={onEdit} />
        <IconButton icon="remove" size="sm" label={t("common.delete")} onClick={onRemove} />
      </span>
    </div>
  );
}
