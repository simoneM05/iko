import { ipc } from "@thock/ipc";
import {
  allThemes,
  findTheme,
  THOCK_TOKEN_NAMES,
  type ThockScheme,
  type ThockTheme,
} from "./thock-themes";
/** localStorage key holding the last painted theme, read pre-paint by bootstrap.tsx. */
export const THEME_STORAGE_KEY = "boardui:theme";
/** localStorage: le scelte dei temi Thock ({themeDark, themeLight, replyFont}),
 *  lette prima del primo disegno da bootstrap.tsx insieme a THEME_STORAGE_KEY. */
export const APPEARANCE_STORAGE_KEY = "thock:appearance";
/** Window event fired by a theme toggle control; carries "dark" | "light". */
export const THEME_CHANGE_EVENT = "boardui:theme-change";

/** The three settings values. Anything unrecognized follows the system. */
export type ThemePreference = "system" | "light" | "dark";

function themePreference(theme: string): ThemePreference {
  return theme === "dark" || theme === "light" ? theme : "system";
}

/** Whether the OS is in dark mode right now, per the browser media query. */
function systemPrefersDark(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-color-scheme: dark)").matches
  );
}

/**
 * Pure: settings value + current OS color scheme → scheme to paint.
 * "system" resolves through the OS; explicit light/dark are fixed.
 */
export function resolveTheme(theme: string, osPrefersDark: boolean): "light" | "dark" {
  const preference = themePreference(theme);
  if (preference === "system") return osPrefersDark ? "dark" : "light";
  return preference;
}

/** Il tema "Classico": l'aspetto della base, nessun token sovrascritto. */
export const CLASSIC_THEME_ID = "classico";

/** Carattere del testo delle risposte. "theme" = quello del tema. */
export type ReplyFont = "theme" | "sans" | "serif" | "mono";
const REPLY_FONTS: readonly ReplyFont[] = ["theme", "sans", "serif", "mono"];

/** Le impostazioni che decidono l'aspetto (sottoinsieme di AppSettings). */
export interface AppearanceSettings {
  /** Modalità: "system" | "light" | "dark". */
  theme: string;
  /** Tema per lo schema scuro: "classico" o l'id di un tema scuro. */
  themeDark?: string;
  /** Tema per lo schema chiaro: "classico" o l'id di un tema chiaro. */
  themeLight?: string;
  replyFont?: string;
}

export interface ResolvedAppearance {
  scheme: ThockScheme;
  /** "classico" oppure l'id di un tema Thock dello schema risolto. */
  themeId: string;
  replyFont: ReplyFont;
}

/** I temi disegnati per uno schema, Classico per primo. */
export function themesForScheme(scheme: ThockScheme): ThockTheme[] {
  return allThemes().filter((theme) => theme.scheme === scheme);
}

/** Un id valido per lo schema, altrimenti Classico: un tema chiaro scelto
 *  come "tema per lo scuro" (o un id sparito) non deve rompere l'aspetto. */
export function normalizeThemeId(id: string | undefined, scheme: ThockScheme): string {
  return findTheme(id, scheme) ? (id as string) : CLASSIC_THEME_ID;
}

/**
 * Pure: impostazioni + schema del sistema → schema, tema e carattere da
 * applicare. La modalità decide lo schema (come prima); lo schema sceglie
 * quale dei due temi usare.
 */
export function resolveAppearance(
  settings: AppearanceSettings,
  osPrefersDark: boolean,
): ResolvedAppearance {
  const scheme = resolveTheme(settings.theme, osPrefersDark);
  const chosen = scheme === "dark" ? settings.themeDark : settings.themeLight;
  const replyFont = REPLY_FONTS.includes(settings.replyFont as ReplyFont)
    ? (settings.replyFont as ReplyFont)
    : "theme";
  return { scheme, themeId: normalizeThemeId(chosen, scheme), replyFont };
}

/** Le scelte di tema salvate per il disegno prima del caricamento delle
 *  impostazioni, con la modalità fissata allo schema dipinto l'ultima volta.
 *  null se non c'è niente in cache. */
export function readCachedAppearance(): AppearanceSettings | null {
  const scheme = window.localStorage.getItem(THEME_STORAGE_KEY);
  if (!scheme) return null;
  let cached: Partial<AppearanceSettings> = {};
  try {
    const raw = window.localStorage.getItem(APPEARANCE_STORAGE_KEY);
    if (raw) cached = JSON.parse(raw) as Partial<AppearanceSettings>;
  } catch {
    cached = {};
  }
  return {
    theme: scheme,
    themeDark: cached.themeDark,
    themeLight: cached.themeLight,
    replyFont: cached.replyFont,
  };
}

/**
 * L'unico punto che applica un tema: ogni token del JSON diventa una variabile
 * --thock-<token> su <html>, e l'attributo data-thock-theme accende la
 * mappatura generica sui token semantici della base (styles/thock-mapping.css).
 * Un tema "native" (Classico) o assente toglie tutto: restano :root / .dark.
 */
function applyThemeTokens(root: HTMLElement, theme: ThockTheme | undefined): void {
  if (!theme || theme.native) {
    root.removeAttribute("data-thock-theme");
    for (const name of THOCK_TOKEN_NAMES) root.style.removeProperty(`--thock-${name}`);
    return;
  }
  for (const name of THOCK_TOKEN_NAMES) root.style.setProperty(`--thock-${name}`, theme.tokens[name]);
  root.setAttribute("data-thock-theme", theme.id);
}

/**
 * Apply the persisted theme to the document root.
 * "system" resolves through the OS color-scheme media query.
 *
 * `syncNative: false` paints only, without telling the native window: the
 * pre-paint call in bootstrap.tsx has a *resolved* cached value and no
 * preference to report, and pinning the native window there is what froze
 * "system" to dark on Windows (see src-tauri/src/settings.rs set_window_theme).
 */
export function applyAppearance(
  settings: AppearanceSettings,
  options: { syncNative?: boolean } = {},
): ResolvedAppearance {
  const resolved = resolveAppearance(settings, systemPrefersDark());
  const root = document.documentElement;
  const dark = resolved.scheme === "dark";
  root.classList.toggle("dark", dark);
  applyThemeTokens(root, findTheme(resolved.themeId, resolved.scheme));
  if (resolved.replyFont === "theme") root.removeAttribute("data-thock-read");
  else root.setAttribute("data-thock-read", resolved.replyFont);
  if (options.syncNative !== false) {
    // Pass the preference, not the resolved scheme: "system" must reach the
    // native side as "follow the OS", otherwise the window stays pinned.
    ipc.setWindowTheme(themePreference(settings.theme)).catch(() => {});
  }
  // Mirror the painted theme into storage for bootstrap.tsx's pre-paint read.
  window.localStorage.setItem(THEME_STORAGE_KEY, dark ? "dark" : "light");
  window.localStorage.setItem(
    APPEARANCE_STORAGE_KEY,
    JSON.stringify({
      themeDark: settings.themeDark,
      themeLight: settings.themeLight,
      replyFont: settings.replyFont,
    }),
  );
  return resolved;
}

/** Persist a theme change (from a toggle control) back into app settings. */
export function bindThemeChangePersistence(): () => void {
  const onChange = (event: Event) => {
    const theme = (event as CustomEvent<string>).detail === "dark" ? "dark" : "light";
    ipc
      .getAppSettings()
      .then((settings) => ipc.updateAppSettings({ ...settings, theme }))
      .catch(() => {});
  };
  window.addEventListener(THEME_CHANGE_EVENT, onChange);
  return () => window.removeEventListener(THEME_CHANGE_EVENT, onChange);
}

/** Follow OS color-scheme flips while the saved theme is "system". Bound at
 * the app root (not the settings page) so it works without opening Settings.
 * The current setting is re-read on every flip, so no re-subscription is
 * needed when the user changes themes. */
export function bindSystemThemeSync(): () => void {
  const mq = window.matchMedia("(prefers-color-scheme: dark)");
  const onChange = () => {
    ipc
      .getAppSettings()
      .then((settings) => {
        if (settings.theme === "system") applyAppearance(settings);
      })
      .catch(() => {});
  };
  mq.addEventListener("change", onChange);
  return () => mq.removeEventListener("change", onChange);
}
