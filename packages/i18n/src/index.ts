import i18n from "i18next";
import { initReactI18next } from "react-i18next";
import { en } from "./messages/en";
import { it } from "./messages/it";

/** Interface languages Kitsubi ships. */
export type UiLanguage = "it" | "en";
/** What the user picks in Settings: a language, or follow the system. */
export type LanguagePreference = UiLanguage | "system";

export const LANGUAGE_STORAGE_KEY = "thock.language";

/** Any saved value that is not a shipped language follows the system: this
 *  covers the retired "zh" / "ko" settings, empty and unknown values. */
export function normalizeLanguagePreference(value: unknown): LanguagePreference {
  return value === "it" || value === "en" ? value : "system";
}

/** The system locale picks Italian when it is it-*, English otherwise. The
 *  webview reports the OS locale through navigator.languages. */
export function systemLanguage(
  locales: readonly string[] = typeof navigator !== "undefined"
    ? (navigator.languages?.length ? navigator.languages : [navigator.language])
    : [],
): UiLanguage {
  const first = (locales[0] ?? "").toLowerCase();
  return first === "it" || first.startsWith("it-") || first.startsWith("it_") ? "it" : "en";
}

/** Preference → the language actually shown. */
export function resolveLanguage(
  preference: unknown,
  locales?: readonly string[],
): UiLanguage {
  const normalized = normalizeLanguagePreference(preference);
  return normalized === "system" ? systemLanguage(locales) : normalized;
}

const stored = (() => {
  try {
    return typeof window !== "undefined" && window.localStorage
      ? window.localStorage.getItem(LANGUAGE_STORAGE_KEY)
      : null;
  } catch {
    return null;
  }
})();

i18n.use(initReactI18next).init({
  resources: {
    it: { translation: it },
    en: { translation: en },
  },
  lng: resolveLanguage(stored),
  fallbackLng: "en",
  interpolation: { escapeValue: false },
});

/** Keep <html lang> in sync with the active UI language (screen readers and
 * font fallback read it). Synced once at init, then on every change. */
function syncHtmlLang(lng: string) {
  document.documentElement.lang = lng;
}
syncHtmlLang(i18n.language);
i18n.on("languageChanged", syncHtmlLang);

export default i18n;
