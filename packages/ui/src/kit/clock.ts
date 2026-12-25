import { readUiPrefs } from "./ui-prefs";

/** The clock chosen in Settings › General, to spread over the options of an
 *  Intl time; nothing when it follows the language. */
export function clockOptions(): Pick<Intl.DateTimeFormatOptions, "hourCycle"> {
  const { clock } = readUiPrefs();
  return clock === "auto" ? {} : { hourCycle: clock === "12" ? "h12" : "h23" };
}

/** "14:30", or "2:30 PM" with the 12-hour clock. */
export function clockTime(at: Date, locale?: string): string {
  const options = clockOptions();
  if (options.hourCycle === "h12") {
    return new Intl.DateTimeFormat(locale, { hour: "numeric", minute: "2-digit", ...options }).format(at);
  }
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(at.getHours())}:${pad(at.getMinutes())}`;
}
