import i18n from "i18next";
import { initReactI18next } from "react-i18next";
import { zh } from "./messages/zh";
import { en } from "./messages/en";
import { ko } from "./messages/ko";

const stored = (() => {
  try {
    return typeof window !== "undefined" && window.localStorage
      ? window.localStorage.getItem("thock.language")
      : null;
  } catch {
    return null;
  }
})();

i18n.use(initReactI18next).init({
  resources: {
    zh: { translation: zh },
    en: { translation: en },
    ko: { translation: ko },
  },
  lng: stored === "en" || stored === "ko" ? stored : "zh",
  fallbackLng: "zh",
  interpolation: { escapeValue: false },
});

/** Keep <html lang> in sync with the active UI language (screen readers and
 * font fallback read it). Synced once at init, then on every change. */
const HTML_LANG_TAGS: Record<string, string> = { zh: "zh-CN", en: "en", ko: "ko" };
function syncHtmlLang(lng: string) {
  document.documentElement.lang = HTML_LANG_TAGS[lng] ?? lng;
}
syncHtmlLang(i18n.language);
i18n.on("languageChanged", syncHtmlLang);

export default i18n;
