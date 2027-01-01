import type { PointerEvent } from "react";
import { useTranslation } from "react-i18next";
import type { Task } from "@thock/ipc/tasks";
import { Icon, kx } from "@thock/ui/kit/primitives";
import { firstLine, isOverdue, rowWhen } from "./groups";
import { IssueLine } from "./IssueLine";

export type RowLook = "today" | "side" | "done";
const PADDING: Record<RowLook, string> = { today: "gap-3.5 px-3 py-[11px]", side: "gap-3 px-3.5 py-2", done: "gap-3.5 px-3 py-[7px]" };
const TITLE: Record<RowLook, string> = {
  today: "text-[16px] leading-[22px] text-fg-1",
  side: "text-[14px] leading-5 text-fg-1",
  done: "text-[15px] leading-5 text-panel-dim",
};

export function TaskRow({ task, look, now, held, onDone, onOpen, onPointerDown }: {
  task: Task;
  look: RowLook;
  now: Date;
  /** It is being dragged. */
  held: boolean;
  onDone: (done: boolean) => void;
  onOpen: () => void;
  onPointerDown: (event: PointerEvent) => void;
}) {
  const { t, i18n } = useTranslation();
  const done = look === "done";
  const when = rowWhen(task, now, i18n.language, t("views.tasks.fromYesterday"));
  const note = firstLine(task.notes);
  return (
    <div
      data-task-row={task.id}
      onPointerDown={onPointerDown}
      className={kx("relative flex items-start rounded-xl transition-opacity duration-(--k-dur-base) hover:bg-hover", PADDING[look], held && "opacity-40")}
    >
      <button
        type="button"
        role="checkbox"
        aria-checked={done}
        aria-label={t("views.tasks.markDone", { text: task.text })}
        onClick={() => onDone(!done)}
        // Easier to hit than it looks.
        className={kx(
          "group/check relative z-1 grid w-[18px] shrink-0 place-items-center outline-none before:absolute before:-inset-y-[9px] before:-right-[7px] before:-left-3",
          look === "today" ? "h-[22px]" : "h-5",
        )}
      >
        <span
          className={kx(
            "relative grid size-[18px] place-items-center rounded-full transition-colors duration-(--k-dur-base) group-focus-visible/check:ring-2 group-focus-visible/check:ring-ring group-focus-visible/check:ring-offset-2 group-focus-visible/check:ring-offset-panel",
            done
              ? "bg-panel-dim text-panel-sheet"
              : "border-[1.5px] border-panel-dim text-transparent group-hover/check:border-fg-1 group-hover/check:text-fg-1",
          )}
        >
          <Icon name="check" size="inline" />
        </span>
      </button>
      <div className="grid min-w-0 flex-1 gap-0.5">
        <button
          type="button"
          data-task-open
          onClick={onOpen}
          // The whole row opens it; the button stays its name and its focus.
          className={kx(
            "text-left break-words outline-none [overflow-wrap:anywhere] after:absolute after:inset-0 after:rounded-xl focus-visible:after:ring-2 focus-visible:after:ring-ring focus-visible:after:ring-inset",
            TITLE[look],
          )}
        >
          {task.text}
        </button>
        {!done && task.issue && <IssueLine issue={task.issue} />}
        {!done && !task.issue && note && <span className="truncate text-[13px] leading-[18px] text-panel-dim">{note}</span>}
      </div>
      {when && (
        <span className={kx("k-tnum flex shrink-0 items-center gap-1.5 text-[14px] text-panel-dim", look === "today" ? "leading-[22px]" : "leading-5")}>
          {task.remindBefore !== null && !isOverdue(task, now) && <Icon name="reminder" size="inline" label={t("views.tasks.reminder")} />}
          {when}
        </span>
      )}
    </div>
  );
}
