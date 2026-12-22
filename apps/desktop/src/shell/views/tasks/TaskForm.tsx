import { useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";
import type { Task, TaskInput, TaskKind } from "@thock/ipc/tasks";
import { Input } from "@thock/ui/components/base/input/input";
import { PillTab, PillTabList } from "@thock/ui/components/base/tabs/pill-tab";
import { Button, Icon, kx } from "@thock/ui/kit/primitives";
import { nextDays, nextHour, parseTime } from "./due";

/** No box around a field: the form is one line of text with small labels under it. */
const PLAIN = "border-0 bg-transparent shadow-none focus-visible:ring-0 dark:bg-transparent";
/** A small field keeps a sign of the keyboard focus. */
const LABEL = kx(PLAIN, "h-7 px-2 text-[13px] hover:bg-muted focus-visible:bg-muted");

/** The native day field. WebKitGTK fills an empty one with the current day in the
 *  normal text color, as if it were chosen: until there is a value, show the
 *  field's name instead, and dim that filler while editing. */
function DayInput({ value, onChange, label }: { value: string; onChange: (value: string) => void; label: string }) {
  return (
    <div className={kx("group relative", value ? "w-32" : "w-28")}>
      <Input
        type="date"
        size="small"
        value={value}
        onChange={onChange}
        aria-label={label}
        inputClassName={kx(LABEL, !value && "text-transparent focus:text-muted-foreground/60")}
      />
      {!value && (
        <span aria-hidden className="pointer-events-none absolute inset-y-0 left-2 flex items-center text-[13px] text-muted-foreground group-focus-within:hidden">
          {label}
        </span>
      )}
    </div>
  );
}

/** New task, or the one being edited. Day, time and reminder show up once there
 *  is something to set them on. `onSubmit` returns whether it was saved:
 *  what was typed stays when it was not. */
export function TaskForm({ task, onSubmit, onCancel }: {
  task?: Task;
  onSubmit: (input: TaskInput) => Promise<boolean>;
  onCancel?: () => void;
}) {
  const { t, i18n } = useTranslation();
  const [kind, setKind] = useState<TaskKind>(task?.kind ?? "task");
  const [text, setText] = useState(task?.text ?? "");
  const [day, setDay] = useState(task?.dueDay ?? "");
  const [time, setTime] = useState(task?.dueTime ?? "");
  const [saving, setSaving] = useState(false);
  const textField = useRef<HTMLInputElement>(null);
  // Back to the text after a choice: Enter on a pill would undo it, not save.
  const resume = () => textField.current?.focus();
  const started = !!task || !!text.trim() || !!day || !!time.trim() || kind === "reminder";
  const incomplete = !text.trim() || (kind === "reminder" && (!day || !time.trim())) || (!!time.trim() && !day);

  const pickKind = (next: TaskKind) => {
    setKind(next);
    resume();
    // A reminder needs both: start from the next hour, or from 9 on a chosen day.
    if (next !== "reminder" || time.trim()) return;
    const start = nextHour(new Date());
    if (!day || day === start.day) {
      setDay(start.day);
      setTime(start.time);
    } else setTime("09:00");
  };
  // The chosen day again means no day.
  const pickDay = (value: string) => {
    setDay(day === value ? "" : value);
    resume();
  };
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (incomplete || saving) return;
    setSaving(true);
    // An unreadable time goes as it is: the refusal says how to write it.
    const saved = await onSubmit({ kind, text, dueDay: day || null, dueTime: (parseTime(time) ?? time) || null });
    setSaving(false);
    if (!saved || task) return;
    setText("");
    setDay("");
    setTime("");
    setKind("task");
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== "Escape" || !onCancel) return;
    e.preventDefault();
    e.stopPropagation();
    onCancel();
  };
  const days = nextDays(new Date());
  const dayName = (value: string, index: number) =>
    index === 0 ? t("views.tasks.today")
    : index === 1 ? t("views.tasks.tomorrow")
    : new Date(`${value}T12:00:00`).toLocaleDateString(i18n.language, { weekday: "short", day: "numeric" });

  return (
    <form
      aria-label={task ? t("views.tasks.edit") : t("views.tasks.new")}
      onSubmit={submit}
      onKeyDown={onKeyDown}
      className="flex flex-col"
    >
      <div className="flex items-center gap-2 border-b pb-1.5 transition-colors duration-(--k-dur-instant) focus-within:border-fg-3">
        {!task && <Icon name="add" className="text-fg-3" />}
        <Input
          ref={textField}
          value={text}
          onChange={setText}
          maxLength={2000}
          autoFocus={!!task}
          aria-label={t("views.tasks.textLabel")}
          placeholder={kind === "reminder" ? t("views.tasks.reminderPlaceholder") : t("views.tasks.taskPlaceholder")}
          inputClassName={kx(PLAIN, "h-8 px-0", task ? "text-ui" : "text-base md:text-base")}
        />
      </div>
      <div
        // Folded, it stays in the page for the animation but out of reach.
        ref={(el) => { el?.toggleAttribute("inert", !started); }}
        className={kx("grid transition-[grid-template-rows,opacity] duration-(--k-dur-slow) ease-(--k-ease)", started ? "grid-rows-[1fr]" : "grid-rows-[0fr] opacity-0")}
      >
        <div className="min-h-0 overflow-hidden">
          <PillTabList aria-label={t("views.tasks.dayLabel")} className="flex flex-wrap pt-2">
            {days.map((value, i) => (
              <PillTab key={value} isSelected={day === value} onSelect={() => pickDay(value)}>{dayName(value, i)}</PillTab>
            ))}
            <DayInput value={days.includes(day) ? "" : day} onChange={setDay} label={t("views.tasks.otherDay")} />
          </PillTabList>
          <div className="flex flex-wrap items-center gap-1 pt-1">
            {/* Not a native time field: WebKitGTK gives it no picker, and typing stops at each part. */}
            <Input
              size="small"
              className="w-16"
              inputClassName={LABEL}
              value={time}
              onChange={setTime}
              onBlur={() => setTime(parseTime(time) ?? time)}
              maxLength={5}
              isInvalid={parseTime(time) === null}
              aria-label={t("views.tasks.timeLabel")}
              placeholder={t("views.tasks.timeLabel")}
            />
            <PillTab isSelected={kind === "reminder"} onSelect={() => pickKind(kind === "reminder" ? "task" : "reminder")}>
              <Icon name="reminder" />
              {t("views.tasks.reminder")}
            </PillTab>
            <div className="ml-auto flex items-center gap-1">
              {onCancel && <Button variant="ghost" onClick={onCancel}>{t("common.cancel")}</Button>}
              <Button type="submit" variant="ghost" disabled={incomplete || saving}>
                {task ? t("common.save") : t("views.tasks.add")}
              </Button>
            </div>
          </div>
        </div>
      </div>
    </form>
  );
}
