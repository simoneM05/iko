import { useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";
import type { RemindBefore, Task, TaskInput } from "@thock/ipc/tasks";
import { Input } from "@thock/ui/components/base/input/input";
import { PillTab, PillTabList } from "@thock/ui/components/base/tabs/pill-tab";
import { Icon, IconButton, kx } from "@thock/ui/kit/primitives";
import { localDay, nextHour, parseTime } from "./due";

/** No box around a field: the form is one line of text with small labels under it. */
const PLAIN = "border-0 bg-transparent shadow-none focus-visible:ring-0 dark:bg-transparent";
/** A small field keeps a sign of the keyboard focus. */
const LABEL = kx(PLAIN, "h-7 px-2 text-[13px] hover:bg-(--k-glass-hover) focus-visible:bg-(--k-glass-hover)");

/** The native day field. WebKitGTK fills an empty one with the current day in the
 *  normal text color, as if it were chosen: until there is a value, show the
 *  field's name instead, and dim that filler while editing. */
function DayInput({ value, onChange, label }: { value: string; onChange: (value: string) => void; label: string }) {
  return (
    <div className={kx("group relative", value ? "w-32" : "w-[118px]")}>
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

/** New task, or the one being edited. Day and reminder show up once there is
 *  something to set them on, the time with the reminder. `onSubmit` returns whether it was saved:
 *  what was typed stays when it was not. */
export function TaskForm({ task, onSubmit, onCancel }: {
  task?: Task;
  onSubmit: (input: TaskInput) => Promise<boolean>;
  onCancel?: () => void;
}) {
  const { t } = useTranslation();
  // The bell is a plain yes or no: "10 minutes before", chosen in the page, stays.
  const [remind, setRemind] = useState<RemindBefore | null>(task?.remindBefore ?? null);
  const reminder = remind !== null;
  const [text, setText] = useState(task?.text ?? "");
  const [day, setDay] = useState(task?.dueDay ?? "");
  const [time, setTime] = useState(task?.dueTime ?? "");
  const [saving, setSaving] = useState(false);
  const textField = useRef<HTMLInputElement>(null);
  // Back to the text after a choice: Enter on a pill would undo it, not save.
  const resume = () => textField.current?.focus();
  const started = !!task || !!text.trim() || !!day || !!time.trim() || reminder;
  const incomplete = !text.trim() || (reminder && (!day || !time.trim())) || (!!time.trim() && !day);

  const toggleReminder = () => {
    resume();
    if (reminder) {
      setRemind(null);
      setTime("");
      return;
    }
    setRemind(0);
    // It needs both: start from the next hour, or from 9 on a chosen day.
    if (time.trim()) return;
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
    const saved = await onSubmit({ text, dueDay: day || null, dueTime: (parseTime(time) ?? time) || null, remindBefore: remind });
    setSaving(false);
    if (!saved || task) return;
    setText("");
    setDay("");
    setTime("");
    setRemind(null);
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== "Escape" || !onCancel) return;
    e.preventDefault();
    e.stopPropagation();
    onCancel();
  };
  const now = new Date();
  const near = [
    { value: localDay(now), name: t("views.tasks.today") },
    { value: localDay(now, 1), name: t("views.tasks.tomorrow") },
  ];

  return (
    <form
      aria-label={task ? t("views.tasks.edit") : t("views.tasks.new")}
      onSubmit={submit}
      onKeyDown={onKeyDown}
      className="rounded-[12px] bg-(--k-glass-hover) focus-within:ring-1 focus-within:ring-ring/60"
    >
      <div className="flex h-9 items-center gap-2.5 px-2.5">
        <Icon name={task ? "edit" : "add"} className="text-muted-foreground" />
        <Input
          ref={textField}
          value={text}
          onChange={setText}
          maxLength={2000}
          autoFocus
          aria-label={t("views.tasks.textLabel")}
          placeholder={reminder ? t("views.tasks.reminderPlaceholder") : t("views.tasks.taskPlaceholder")}
          className="min-w-0 flex-1"
          inputClassName={kx(PLAIN, "h-9 px-0 text-[13.5px] md:text-[13.5px]")}
        />
      </div>
      <div
        // Folded, it stays in the page for the animation but out of reach.
        ref={(el) => { el?.toggleAttribute("inert", !started); }}
        className={kx("grid transition-[grid-template-rows,opacity] duration-(--k-dur-slow) ease-(--k-ease)", started ? "grid-rows-[1fr]" : "grid-rows-[0fr] opacity-0")}
      >
        <div className="flex min-h-0 items-center gap-0.5 overflow-hidden px-1.5">
          <PillTabList aria-label={t("views.tasks.dayLabel")} className="gap-0.5 pb-1.5">
            {near.map(({ value, name }) => (
              <PillTab key={value} isSelected={day === value} onSelect={() => pickDay(value)}>{name}</PillTab>
            ))}
            <DayInput value={near.some(({ value }) => value === day) ? "" : day} onChange={setDay} label={t("views.tasks.otherDay")} />
          </PillTabList>
          <PillTab isSelected={reminder} onSelect={toggleReminder} title={t("views.tasks.reminder")} className="mb-1.5">
            <Icon name="reminder" />
          </PillTab>
          {/* A plain task has a time only when it came with one (kitsubi --tasks). */}
          {(reminder || time !== "") && (
            // Not a native time field: WebKitGTK gives it no picker, and typing stops at each part.
            <Input
              size="small"
              className="mb-1.5 w-14"
              inputClassName={LABEL}
              value={time}
              onChange={setTime}
              onBlur={() => setTime(parseTime(time) ?? time)}
              maxLength={5}
              isInvalid={parseTime(time) === null}
              aria-label={t("views.tasks.timeLabel")}
              placeholder={t("views.tasks.timeLabel")}
            />
          )}
          <IconButton
            type="submit"
            icon="send"
            size="sm"
            label={task ? t("common.save") : t("views.tasks.add")}
            disabled={incomplete || saving}
            className="mb-1.5 ml-auto rounded-full bg-primary text-primary-foreground hover:bg-primary/90 hover:text-primary-foreground"
          />
        </div>
      </div>
    </form>
  );
}
