import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { tasksIpc, type Task } from "@thock/ipc/tasks";
import { Checkbox } from "@thock/ui/components/base/checkbox/checkbox";
import { ConfirmDialog } from "@thock/ui/components/dialogs";
import { Icon, IconButton, kx } from "@thock/ui/kit/primitives";
import { PageFrame } from "../PageFrame";
import { groupTasks, TASK_GROUPS, whenText, type TaskGroup } from "./due";
import { useTasks } from "./store";
import { TaskForm } from "./TaskForm";

/** Tasks and reminders: what to do, by day. A desktop bar can add to the same
 *  list, so it is read again when the page opens and the window gets focus. */
export function TasksPage() {
  const { t } = useTranslation();
  const { items, error, load, run } = useTasks();
  const [now, setNow] = useState(() => new Date());
  const [editing, setEditing] = useState<number | null>(null);
  const [removing, setRemoving] = useState<Task | null>(null);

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
  return (
    <PageFrame title={t("shell.tasks")}>
      <TaskForm onSubmit={(input) => run(() => tasksIpc.add(input))} />
      {error && <p role="alert" className="text-ui text-error">{error}</p>}
      {items?.length === 0 && <p className="text-ui text-fg-3">{t("views.tasks.emptyTitle")}</p>}
      {TASK_GROUPS.map((group) => groups[group].length > 0 && (
        <section key={group} className="flex flex-col gap-1">
          <h2 className={kx("text-small font-medium", group === "overdue" ? "text-error" : "text-fg-3")}>{t(`views.tasks.group.${group}`)}</h2>
          <ul role="list" className="-mx-2">
            {groups[group].map((task) => (
              <li key={task.id} className="k-enter">
                {editing === task.id ? (
                  <div className="px-2 py-1.5">
                    <TaskForm
                      task={task}
                      onCancel={() => setEditing(null)}
                      onSubmit={async (input) => {
                        const saved = await run(() => tasksIpc.update(task.id, input));
                        if (saved) setEditing(null);
                        return saved;
                      }}
                    />
                  </div>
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
            ))}
          </ul>
        </section>
      ))}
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
    </PageFrame>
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
    <div className="group flex min-h-10 items-center gap-3 rounded-md px-2 py-1.5 text-ui hover:bg-muted/50">
      <Checkbox className="[&>button]:rounded-full" isSelected={done} onChange={onDone} aria-label={t("views.tasks.markDone", { text: task.text })} />
      <span className={kx("min-w-0 flex-1 break-words whitespace-pre-wrap", done ? "text-fg-3 line-through" : "text-fg-1")}>{task.text}</span>
      {task.kind === "reminder" && <Icon name="reminder" className="text-fg-3" label={t("views.tasks.reminder")} />}
      {when && <span className={kx("k-tnum shrink-0 text-small", group === "overdue" ? "text-error" : "text-fg-3")}>{when}</span>}
      <span className="flex shrink-0 opacity-0 transition-opacity duration-(--k-dur-instant) group-focus-within:opacity-100 group-hover:opacity-100">
        <IconButton icon="edit" size="sm" label={t("views.tasks.edit")} onClick={onEdit} />
        <IconButton icon="remove" size="sm" label={t("common.delete")} onClick={onRemove} />
      </span>
    </div>
  );
}
