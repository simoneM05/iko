/**
 * A blank sheet: text with no file behind it, opened at once to paste or write
 * something in. It is a tab like a file's, under a path no disk has, until it
 * is saved; its text is kept here, so closing Kitsubi does not lose it.
 */
import i18n from "@thock/i18n";
import { isWeb } from "@thock/ipc/platform";

const SHEET_PREFIX = "untitled:";
const STORED_PREFIX = "thock.sheet:";
/** Characters of all the sheets together. The app's storage holds a few
 *  megabytes and serves everything else too. */
export const SHEETS_LIMIT = 1_000_000;
const TITLE_LENGTH = 40;

/** In a browser a sheet belongs to its tab: with the storage all the tabs
 *  share, one would write over or drop the sheets of another. */
const storage = (): Storage => (isWeb ? sessionStorage : localStorage);

export const isSheet = (path: string): boolean => path.startsWith(SHEET_PREFIX);

const sheetPath = (n: number) => `${SHEET_PREFIX}${n}`;
const numberOf = (path: string) => path.slice(SHEET_PREFIX.length);

/** The first line that says something, or "Untitled N". */
export function sheetTitle(path: string, text: string): string {
  // Only the top: this runs at every keystroke.
  const line = text.slice(0, 2_000).split("\n").find((part) => /[\p{L}\p{N}]/u.test(part));
  if (!line) return i18n.t("files.untitled", { n: numberOf(path) });
  // Marks that turn the writing direction around would reach the text next to the title.
  const clean = Array.from(line.replace(/[\u202A-\u202E\u2066-\u2069]/g, "").replace(/\s+/g, " ").trim());
  return clean.length > TITLE_LENGTH ? `${clean.slice(0, TITLE_LENGTH).join("").trimEnd()}…` : clean.join("");
}

/** The name proposed when it is saved. */
export function sheetFileName(path: string, text: string): string {
  return `untitled-${numberOf(path)}.${isJson(text) ? "json" : "txt"}`;
}

function isJson(text: string): boolean {
  if (!/^\s*[[{]/.test(text)) return false;
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

/** The kept sheets, oldest number first. */
export function readSheets(): { path: string; text: string }[] {
  const kept = storage();
  const found: { n: number; text: string }[] = [];
  for (let i = 0; i < kept.length; i += 1) {
    const key = kept.key(i);
    const n = key?.startsWith(STORED_PREFIX) ? Number(key.slice(STORED_PREFIX.length)) : NaN;
    if (Number.isInteger(n) && n > 0) found.push({ n, text: kept.getItem(key!) ?? "" });
  }
  return found.sort((a, b) => a.n - b.n).map(({ n, text }) => ({ path: sheetPath(n), text }));
}

/** The first number neither open nor kept (one may be kept and not open). */
export function freeSheetPath(taken: (path: string) => boolean): string {
  const kept = storage();
  let n = 1;
  while (taken(sheetPath(n)) || kept.getItem(STORED_PREFIX + n) !== null) n += 1;
  return sheetPath(n);
}

/** False when it does not fit: what was kept before stays. */
export function keepSheet(path: string, text: string): boolean {
  const others = readSheets().reduce((sum, sheet) => (sheet.path === path ? sum : sum + sheet.text.length), 0);
  if (others + text.length > SHEETS_LIMIT) return false;
  try {
    storage().setItem(STORED_PREFIX + numberOf(path), text);
    return true;
  } catch {
    return false;
  }
}

export function forgetSheet(path: string): void {
  storage().removeItem(STORED_PREFIX + numberOf(path));
}
