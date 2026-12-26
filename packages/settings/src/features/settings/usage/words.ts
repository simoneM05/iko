/** Figures and times as the Usage page writes them. */
import type { TFunction } from "i18next";
import { CLI_DISPLAY_NAMES } from "@thock/ui/components/foundations/icons/engine-brands";
import { clockTime } from "@thock/ui/kit/clock";
import { formatUsd } from "@thock/chat/features/chat/cost-counter";
import type { Amount, UsageMetric } from "./usage-data";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

export const engineName = (id: string) => CLI_DISPLAY_NAMES[id] ?? id;
/** "Claude", the way one says it. */
export const shortName = (id: string) => engineName(id).split(" ")[0]!;

/** The article Italian puts before a percentage, elided before "otto", "undici",
 *  "ottanta…" and "uno". Other languages have none. */
export function article(percent: number, form: "il " | "al " | "Il ", locale: string): string {
  if (!locale.startsWith("it")) return "";
  if (!/^(1|8|11|8\d)$/.test(String(percent))) return form;
  return { "il ": "l'", "al ": "all'", "Il ": "L'" }[form];
}

/** A round sum without cents: a budget. */
export const wholeUsd = (usd: number, locale: string) =>
  new Intl.NumberFormat(locale, { style: "currency", currency: "USD", currencyDisplay: "narrowSymbol", maximumFractionDigits: 2, minimumFractionDigits: Number.isInteger(usd) ? 0 : 2 }).format(usd);

/** "186 mln", "12k": the short form, without shouting. */
export const tokensText = (tokens: number, locale: string) =>
  new Intl.NumberFormat(locale, { notation: "compact", maximumSignificantDigits: 3 })
    .formatToParts(tokens)
    .map((part) => (part.type === "compact" && (part.value.length > 1 || part.value === "K") ? part.value.toLowerCase() : part.value))
    .join("");

export const amountText = (amount: Pick<Amount, "value" | "estimated">, metric: UsageMetric, locale: string) =>
  metric === "tokens" ? tokensText(amount.value, locale) : formatUsd(amount.value, amount.estimated, locale);

const dayAt = (ms: number, shift = 0) => {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + shift).getTime();
};

/** "verso le 16:40", "oggi verso le 18:00", "giovedì". */
export function aroundText(t: TFunction, atMs: number, nowMs: number, locale: string, short: boolean): string {
  const time = clockTime(new Date(atMs), locale);
  if (short) return t("pages.usage.when.around", { time });
  if (dayAt(atMs) === dayAt(nowMs)) return t("pages.usage.when.today", { time });
  if (dayAt(atMs) === dayAt(nowMs, 1)) return t("pages.usage.when.tomorrow", { time });
  return t("pages.usage.when.day", { day: weekday(atMs, locale) });
}

export const weekday = (ms: number, locale: string) => new Intl.DateTimeFormat(locale, { weekday: "long" }).format(ms);
export const dayMonth = (at: Date | number, locale: string) => new Intl.DateTimeFormat(locale, { day: "numeric", month: "long" }).format(at);

/** "50 minuti", "3 ore", "2 giorni": rounded, never "0". */
export function lastingText(t: TFunction, ms: number): string {
  const minutes = ms / 60_000;
  if (minutes < 57) return t("pages.usage.wait.minutes", { count: minutes < 10 ? Math.max(1, Math.round(minutes)) : Math.round(minutes / 5) * 5 });
  if (ms < 23.5 * HOUR) return t("pages.usage.wait.hours", { count: Math.max(1, Math.round(ms / HOUR)) });
  return t("pages.usage.wait.days", { count: Math.max(1, Math.round(ms / DAY)) });
}

export const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
