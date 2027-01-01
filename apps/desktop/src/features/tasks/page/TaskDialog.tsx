import { lazy, Suspense, useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import type { RemindBefore, Task, TaskIssue } from "@thock/ipc/tasks";
import { PropertyRow, TwoPartDialog } from "@thock/ui/kit/panel-page";
import { Icon, IconButton, kx } from "@thock/ui/kit/primitives";
import { useTasks } from "../store";
import { ChoiceRow } from "./ChoiceRow";
import { DateValue } from "./DateValue";
import { hourChoices, moveTo, placeOf, PLACES, withDate, withReminder, withTime, type Place } from "./groups";
import { IssueLine } from "./IssueLine";
import { useTaskEdit } from "./use-task-edit";

const NotesField = lazy(() => import("./NotesField"));

const REMINDERS = [
  [null, "remindNo"],
  [0, "remindAtTime"],
  [10, "remindTen"],
  [60, "remindHour"],
] as const;

/** A task opened: what it says on the left, when it is for on the right.
 *  Nothing has a Save button; `useTaskEdit` keeps what is written. */
export function TaskDialog({ task: found, open, now, onClose, onDone, onRemove, onOpenIssue }: {
  /** null once it is no longer in the list. */
  task: Task | null;
  open: boolean;
  now: Date;
  onClose: () => void;
  /** Asked with everything already saved. */
  onDone: (task: Task, done: boolean) => Promise<boolean>;
  onRemove: (task: Task) => Promise<boolean>;
  onOpenIssue?: (issue: TaskIssue) => void;
}) {
  const last = useRef(found);
  if (found) last.current = found;
  // It is mounted with one, so there always is.
  const task = found ?? last.current!;
  const { t } = useTranslation();
  const error = useTasks((s) => s.error);
  const { draft, write, leave, save, discard, isUnsaved } = useTaskEdit(task);
  const notes = useRef<HTMLDivElement>(null);
  /** A first try to close could not save. */
  const refused = useRef(false);

  const gone = found === null;
  useEffect(() => {
    // Deleted from outside: nothing to stay for, unless it holds unsaved text.
    if (open && gone && !isUnsaved()) onClose();
  }, [open, gone, isUnsaved, onClose]);

  const close = async (then?: () => void) => {
    // The second time the text is let go: the error has been read.
    if (!(await save()) && isUnsaved() && !refused.current) {
      refused.current = true;
      return;
    }
    discard();
    onClose();
    then?.();
  };

  const place = placeOf(task, now);
  const done = task.doneAt !== null;
  const title = draft.text ?? task.text;
  const change = (field: "text" | "notes", value: string) => {
    refused.current = false;
    write(field, value);
  };
  const none = { value: null, text: t("views.tasks.noTime") };

  const left = (
    <div className="grid grid-cols-[minmax(0,1fr)] content-start gap-3.5">
      {/* The hidden copy gives the field the height of its text. */}
      <div className="grid grid-cols-[minmax(0,1fr)] text-[22px] leading-7 font-semibold tracking-[-0.025em] text-fg-1 md:text-[27px] md:leading-[34px]">
        <div aria-hidden className="invisible col-start-1 row-start-1 [overflow-wrap:anywhere] whitespace-pre-wrap">{title}{" "}</div>
        <textarea
          rows={1}
          value={title}
          maxLength={2000}
          spellCheck={false}
          aria-label={t("views.tasks.titleLabel")}
          placeholder={t("views.tasks.titleLabel")}
          // One line of text, however long: a pasted break becomes a space.
          onChange={(event) => change("text", event.target.value.replace(/\s*\n\s*/g, " "))}
          onBlur={() => void leave("text")}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
            event.preventDefault();
            notes.current?.querySelector<HTMLElement>(".cm-content")?.focus();
          }}
          className="col-start-1 row-start-1 size-full resize-none overflow-hidden bg-transparent [overflow-wrap:anywhere] outline-none placeholder:text-panel-dim"
        />
      </div>
      <div ref={notes} className="min-h-[200px]">
        <Suspense fallback={<p className="text-[16px] leading-[26px] whitespace-pre-wrap text-fg-1">{task.notes}</p>}>
          <NotesField
            value={draft.notes ?? task.notes}
            label={t("views.tasks.notesLabel")}
            onChange={(value) => change("notes", value)}
            onBlur={() => void leave("notes")}
          />
        </Suspense>
      </div>
    </div>
  );

  const { issue } = task;
  const card = issue && (
    <>
      <span className="flex min-w-0 items-start gap-2 text-[14px] leading-5 text-fg-1">
        <Icon name="issue" className="mt-0.5 text-panel-dim" />
        <span className="min-w-0 [overflow-wrap:anywhere]">{issue.title}</span>
      </span>
      <IssueLine issue={issue} />
    </>
  );
  const CARD = "grid w-full gap-1 rounded-xl bg-panel-card px-3 py-2.5 text-left";

  const right = (
    <>
      <button
        type="button"
        onClick={() => {
          // Back to do, it stays open: its day can be chosen now.
          if (done) void save().then(() => onDone(task, false));
          else void close(() => void onDone(task, true));
        }}
        className={kx(
          "mb-3 flex h-[42px] shrink-0 items-center justify-center gap-2 rounded-xl px-3.5 text-[14px] font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-panel-dialog",
          done ? "bg-selected text-fg-1 hover:bg-hover" : "bg-primary-solid text-on-primary hover:bg-primary-hover",
        )}
      >
        {!done && <Icon name="check" />}
        {t(done ? "views.tasks.markAsToDo" : "views.tasks.markAsDone")}
      </button>
      {error && <p role="alert" className="mb-2 text-ui text-error">{error}</p>}
      {!done && (
        <>
          <ChoiceRow<Place>
            label={t("views.tasks.dayLabel")}
            icon="day"
            value={place}
            choices={PLACES.map((p) => ({ value: p, text: t(`views.tasks.${p}`) }))}
            onPick={(to) => void save((stored) => moveTo(stored, to ?? place, now))}
          />
          {place === "later" && (
            <PropertyRow label={t("views.tasks.dateLabel")}>
              <DateValue day={task.dueDay} now={now} onPick={(day) => save((stored) => withDate(stored, day, now))} />
            </PropertyRow>
          )}
          {task.dueDay !== null && (
            <ChoiceRow
              label={t("views.tasks.timeLabel")}
              icon="queued"
              value={task.dueTime}
              choices={[none, ...hourChoices(task.dueTime).map((hour) => ({ value: hour, text: hour }))]}
              onPick={(hour) => void save((stored) => withTime(stored, hour, now))}
            />
          )}
          {task.dueTime !== null && (
            <ChoiceRow
              label={t("views.tasks.remindLabel")}
              icon="reminder"
              value={task.remindBefore === null ? null : String(task.remindBefore)}
              choices={REMINDERS.map(([before, name]) => ({ value: before === null ? null : String(before), text: t(`views.tasks.${name}`) }))}
              onPick={(before) => void save((stored) => withReminder(stored, before === null ? null : (Number(before) as RemindBefore), now))}
            />
          )}
        </>
      )}
      {issue && (
        <section aria-labelledby="task-issue" className="mt-4 grid gap-1.5">
          <h3 id="task-issue" className="text-ui leading-[18px] font-medium text-panel-dim">{t("views.tasks.issue")}</h3>
          {onOpenIssue ? (
            <button
              type="button"
              onClick={() => void close(() => onOpenIssue(issue))}
              className={`${CARD} outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-ring`}
            >
              {card}
            </button>
          ) : (
            <div className={CARD}>{card}</div>
          )}
        </section>
      )}
    </>
  );

  return (
    <TwoPartDialog
      open={open}
      onOpenChange={(next) => !next && void close()}
      label={task.text}
      size="task"
      corner={
        <IconButton
          icon="remove"
          size="sm"
          label={t("common.delete")}
          onClick={async () => {
            // Undo brings back what was stored last: store what is written first.
            await save();
            const whole = useTasks.getState().items?.find((item) => item.id === task.id) ?? task;
            if (await onRemove(whole)) {
              discard();
              onClose();
            }
          }}
        />
      }
      left={left}
      right={right}
    />
  );
}
