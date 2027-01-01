import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Icon } from "@thock/ui/kit/primitives";
import { localDay, whenText } from "../due";
import { VALUE } from "./ChoiceRow";

/** A date typed by hand passes through others: wait for the last one. */
const PAUSE = 500;

/** The date of a task for later: its words, and the field of the system over
 *  them, which opens the calendar wherever it is pressed. */
export function DateValue({ day, now, onPick }: { day: string | null; now: Date; onPick: (day: string | null) => Promise<unknown> }) {
  const { t, i18n } = useTranslation();
  const input = useRef<HTMLInputElement>(null);
  /** Chosen and not given yet; undefined = nothing. */
  const [chosen, setChosen] = useState<string>();
  const pending = useRef<string>();
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const latest = useRef({ day, now, onPick });
  latest.current = { day, now, onPick };

  const give = async () => {
    clearTimeout(timer.current);
    const value = pending.current;
    pending.current = undefined;
    if (value === undefined) return;
    const { day, now, onPick } = latest.current;
    const fits = value === "" || value >= localDay(now);
    if (fits && value !== (day ?? "")) await onPick(value || null);
    if (pending.current !== undefined) return;
    setChosen(undefined);
    if (input.current) input.current.value = latest.current.day ?? "";
  };
  const giveNow = useRef(give);
  giveNow.current = give;
  useEffect(() => () => void giveNow.current(), []);

  // Not a controlled field: React would clear what is half typed.
  useEffect(() => {
    if (input.current && pending.current === undefined) input.current.value = day ?? "";
  }, [day]);

  const shown = chosen ?? day ?? "";
  const words = { today: t("views.tasks.today"), tomorrow: t("views.tasks.tomorrow") };
  return (
    <span className={`${VALUE} relative focus-within:ring-2 focus-within:ring-ring`}>
      <Icon name="day" className="text-panel-dim" />
      <span className="truncate">{shown ? whenText({ dueDay: shown, dueTime: null }, now, i18n.language, words) : t("views.tasks.noDate")}</span>
      <input
        ref={input}
        type="date"
        aria-label={t("views.tasks.dateLabel")}
        defaultValue={day ?? ""}
        min={localDay(now)}
        max="9999-12-31"
        onClick={(event) => {
          try {
            event.currentTarget.showPicker();
          } catch {
            // Not in every webview: the field can still be typed in.
          }
        }}
        onChange={(event) => {
          if (event.target.validity.badInput) return;
          pending.current = event.target.value;
          setChosen(event.target.value);
          clearTimeout(timer.current);
          timer.current = setTimeout(() => void giveNow.current(), PAUSE);
        }}
        onBlur={() => void give()}
        onKeyDown={(event) => {
          if (event.key === "Enter") void give();
        }}
        className="absolute inset-0 size-full cursor-pointer opacity-0"
      />
    </span>
  );
}
