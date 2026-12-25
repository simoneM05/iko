import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { ipc, type AppSettings } from "@thock/ipc";
import { IS_WINDOWS, isWeb, pickFile } from "@thock/ipc/platform";
import { applyAppearance, type AppearanceSettings } from "@thock/themes/theme";
import {
  applyInterfaceTypography,
  type InterfaceTypographyPreferences,
} from "@thock/workbench/features/settings/interface-typography";
import {
  applyFontPreferences,
  CUSTOM_FONT_VALUE,
  ensureCustomFontLoaded,
  fontErrorMessage,
  fontRole,
  normalizeFontMode,
  type FontField,
  type FontPreferences,
} from "@thock/workbench/features/settings/font";
import {
  normalizeWindowOpacity,
  setWindowChromePreference,
  wantsTransparency,
} from "@thock/workbench/features/settings/window-chrome";
import { useChatStore } from "@thock/chat/features/chat/store";
import {
  ensureNotificationPermission,
  updateCachedNotificationPreferences,
} from "@thock/chat/features/chat/notifications";
import {
  LANGUAGE_STORAGE_KEY,
  normalizeLanguagePreference,
  resolveLanguage,
} from "@thock/i18n";
import type { WindowChromePatch } from "./WindowTransparencyRows";

/** Extensions offered by the font file dialog; the backend additionally
 *  checks the first bytes, so a renamed file still fails with a clear error. */
const FONT_FILE_EXTENSIONS = ["ttf", "otf", "ttc", "woff", "woff2"];

/** AppSettings → the four font fields applyFontPreferences persists. */
function fontPreferencesOf(settings: AppSettings): FontPreferences {
  return {
    fontFamily: settings.fontFamily,
    uiFontSize: settings.uiFontSize,
    contentFontSize: settings.contentFontSize,
    codeFontSize: settings.codeFontSize,
    uiFontWeight: settings.uiFontWeight,
    codeFontFamily: settings.codeFontFamily,
    fontFile: settings.fontFile,
    codeFontFile: settings.codeFontFile,
  };
}

/**
 * App settings as the General and Appearance pages edit them: the loaded
 * values, one save path that touches only the changed fields, and the
 * handlers whose change must also be seen at once somewhere else (theme,
 * fonts, language, window, chat store).
 */
export function useAppSettings() {
  const { t, i18n } = useTranslation();
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Row whose uploaded font is being read/registered; null = idle. Used to
  // block a second pick.
  const [typographyBusy, setTypographyBusy] = useState(false);
  const [fontBusy, setFontBusy] = useState<FontField | null>(null);
  // Whether the window currently has system decorations (isDecorated);
  // null = not read back yet.
  const [decorated, setDecorated] = useState<boolean | null>(null);

  useEffect(() => {
    let cancelled = false;
    ipc
      .getAppSettings()
      .then((s) => {
        if (cancelled) return;
        setSettings(s);
        applyAppearance(s);
      })
      .catch((e) => {
        if (!cancelled) setError(String(e));
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // "system" theme follows the OS via a listener bound at the app root
  // (App.tsx → bindSystemThemeSync), so it works without opening Settings.

  // Read-modify-write: the local `settings` descends from a mount-time
  // snapshot; persisting it whole would clobber concurrent edits (CLI config
  // page, chat-side model pinning). Apply each patch onto a fresh read.
  const save = useCallback(async (patch: Partial<AppSettings>): Promise<boolean> => {
    try {
      const latest = await ipc.getAppSettings();
      const next = { ...latest, ...patch };
      await ipc.updateAppSettings(next);
      setSettings(next);
      setError(null);
      return true;
    } catch (e) {
      setError(String(e));
      return false;
    }
  }, []);

  // Modalità, tema per lo scuro / per il chiaro, carattere delle risposte:
  // si applica subito e si salva solo il campo cambiato.
  const onAppearanceChange = (patch: Partial<AppearanceSettings>) => {
    if (!settings) return;
    const next = { ...settings, ...patch };
    setSettings(next);
    applyAppearance(next);
    void save(patch);
  };

  // "Does the window have system decorations now" = the titlebar style
  // actually in effect, used to tell whether the setting
  // needs a restart to apply (enables the restart button). Only needed on
  // Windows desktop.
  useEffect(() => {
    if (!IS_WINDOWS || isWeb) return;
    let alive = true;
    try {
      getCurrentWindow()
        .isDecorated()
        .then((value) => {
          if (alive) setDecorated(value);
        })
        .catch(() => {});
    } catch {
      // Skip silently in the browser / outside Tauri
    }
    return () => {
      alive = false;
    };
  }, []);

  const onTitlebarChange = (key: string) => {
    if (!settings) return;
    const titlebar = key;
    setSettings({ ...settings, titlebar });
    void save({ titlebar });
  };

  // Linux window transparency / frame opacity: shown at once (window-chrome.ts),
  // then saved. A failed save puts the window and the row back, so neither
  // shows a value that is not on disk (the error line says why).
  const onWindowChromeChange = (patch: WindowChromePatch) => {
    if (!settings) return;
    const before = settings;
    setSettings({ ...settings, ...patch });
    setWindowChromePreference({ wanted: patch.windowTransparency, opacity: patch.windowOpacity });
    void save(patch).then((saved) => {
      if (saved) return;
      setSettings(before);
      setWindowChromePreference({
        wanted: wantsTransparency(before),
        opacity: normalizeWindowOpacity(before.windowOpacity),
      });
    });
  };

  const onLanguageChange = (key: string) => {
    if (!settings) return;
    const language = normalizeLanguagePreference(key);
    setSettings({ ...settings, language });
    void i18n.changeLanguage(resolveLanguage(language));
    localStorage.setItem(LANGUAGE_STORAGE_KEY, language);
    void save({ language });
  };
  const onThreadLimitChange = (n: number) => {
    if (!settings || n === settings.sidebarThreadLimit) return;
    setSettings({ ...settings, sidebarThreadLimit: n });
    useChatStore.getState().setThreadLimit(n);
    void save({ sidebarThreadLimit: n });
  };
  const onSendShortcutChange = (key: string) => {
    if (!settings) return;
    const composerSendShortcut = key;
    setSettings({ ...settings, composerSendShortcut });
    useChatStore.getState().setSendShortcut(composerSendShortcut);
    void save({ composerSendShortcut });
  };
  const onThinkingAutoCollapseChange = (autoCollapse: boolean) => {
    if (!settings) return;
    setSettings({ ...settings, thinkingAutoCollapse: autoCollapse });
    useChatStore.getState().setThinkingAutoCollapse(autoCollapse);
    void save({ thinkingAutoCollapse: autoCollapse });
  };
  const onWideLayoutChange = (wide: boolean) => {
    if (!settings) return;
    setSettings({ ...settings, chatWideLayout: wide });
    useChatStore.getState().setWideLayout(wide);
    void save({ chatWideLayout: wide });
  };
  const onNotificationPrefChange = (patch: Partial<AppSettings>) => {
    if (!settings) return;
    setSettings({ ...settings, ...patch });
    updateCachedNotificationPreferences(patch);
    if (patch.notificationsEnabled) {
      void ensureNotificationPermission();
    }
    void save(patch);
  };
  /** Font-family changes share one save path; a failed save restores the
   *  applied font and cache instead of leaving a temporary choice active. */
  const onFontModeChange = async (field: FontField, value: string): Promise<boolean> => {
    if (!settings || fontBusy || typographyBusy) return false;
    const normalized = normalizeFontMode(value);
    const next = { ...settings, [field]: normalized };
    setFontBusy(field);
    try {
      const path = next[field === "fontFamily" ? "fontFile" : "codeFontFile"];
      if (normalized === CUSTOM_FONT_VALUE && path) {
        // Explicitly returning to file mode retries a failed startup load.
        await ensureCustomFontLoaded(fontRole(field), path, { force: true });
      }
      setSettings(next);
      applyFontPreferences(fontPreferencesOf(next));
      const saved = await save({ [field]: normalized });
      if (!saved) {
        setSettings(settings);
        applyFontPreferences(fontPreferencesOf(settings));
      }
      return saved;
    } catch (e) {
      setError(fontErrorMessage(e, t));
      return false;
    } finally {
      setFontBusy(null);
    }
  };

  const onTypographyChange = async (patch: InterfaceTypographyPreferences) => {
    if (!settings || typographyBusy || fontBusy) return;
    const next = { ...settings, ...patch };
    setTypographyBusy(true);
    setSettings(next);
    applyInterfaceTypography(next);
    const saved = await save(patch);
    if (!saved) {
      setSettings(settings);
      applyInterfaceTypography(settings);
    }
    setTypographyBusy(false);
  };

  /** Font upload: the setting is replaced only after load and save succeed;
   *  cancel or failure keeps the previous choice. */
  const onFontFilePick = async (field: FontField): Promise<boolean> => {
    if (!settings || fontBusy || typographyBusy) return false;
    setFontBusy(field);
    try {
      const path = await pickFile(t("settings.fontPickTitle"), [
        { name: t("settings.fontFileFilter"), extensions: FONT_FILE_EXTENSIONS },
      ]);
      if (!path) return false;
      await ensureCustomFontLoaded(fontRole(field), path, { force: true });
      const fileField = field === "fontFamily" ? "fontFile" : "codeFontFile";
      const next = { ...settings, [field]: CUSTOM_FONT_VALUE, [fileField]: path };
      const saved = await save({ [field]: CUSTOM_FONT_VALUE, [fileField]: path });
      if (!saved) {
        if (settings[field] === CUSTOM_FONT_VALUE && settings[fileField]) {
          await ensureCustomFontLoaded(fontRole(field), settings[fileField], { force: true });
        }
        return false;
      }
      applyFontPreferences(fontPreferencesOf(next));
      return true;
    } catch (e) {
      setError(fontErrorMessage(e, t));
      return false;
    } finally {
      setFontBusy(null);
    }
  };
  /** Several looks at once (the "back to the defaults" of an Appearance tab):
   *  one save, and everything applied again as if each had been picked. */
  const onLookReset = (patch: Partial<AppSettings>) => {
    if (!settings || typographyBusy || fontBusy) return;
    const before = settings;
    const show = (next: AppSettings) => {
      setSettings(next);
      applyAppearance(next);
      applyFontPreferences(fontPreferencesOf(next));
      setWindowChromePreference({
        wanted: wantsTransparency(next),
        opacity: normalizeWindowOpacity(next.windowOpacity),
      });
      useChatStore.getState().setWideLayout(next.chatWideLayout === true);
    };
    show({ ...settings, ...patch });
    void save(patch).then((saved) => {
      if (!saved) show(before);
    });
  };
  /** A field nothing else mirrors: shown at once, put back if the save fails. */
  const onPatch = (patch: Partial<AppSettings>) => {
    if (!settings) return;
    const before = settings;
    setSettings({ ...settings, ...patch });
    void save(patch).then((saved) => {
      if (!saved) setSettings(before);
    });
  };
  return {
    settings,
    error,
    onPatch,
    onLookReset,
    decorated,
    fontBusy,
    onAppearanceChange,
    onTitlebarChange,
    onWindowChromeChange,
    onLanguageChange,
    onThreadLimitChange,
    onSendShortcutChange,
    onThinkingAutoCollapseChange,
    typographyBusy,
    onTypographyChange,
    onWideLayoutChange,
    onFontModeChange,
    onFontFilePick,
    onNotificationPrefChange,
  };
}

export type AppSettingsState = ReturnType<typeof useAppSettings>;
