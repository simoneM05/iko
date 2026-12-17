import { PlainButton } from "@thock/ui/components/base/buttons/plain-button";
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { Key, KeyboardEvent } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import Upload from "lucide-react/dist/esm/icons/upload";

import { Select, SelectItem } from "@thock/ui/components/base/select/select";
import { Input } from "@thock/ui/components/base/input/input";
import { Button } from "@thock/ui/components/base/buttons/button";
import { Button as KButton } from "@thock/ui/kit/primitives";
import { Switch } from "@thock/ui/components/base/switch/switch";
import {
  SettingsCard,
  SettingsRow,
  SettingsSectionLabel,
} from "@thock/ui/components/application/settings/settings-rows";
import { ipc, type AppSettings } from "@thock/ipc";
import { IS_LINUX, IS_WINDOWS, isWeb, pickFile } from "@thock/ipc/platform";
import { applyAppearance, type AppearanceSettings } from "@thock/themes/theme";
import { SegmentedControl, ThemeSelect } from "./ThemePicker";
import ChevronDown from "lucide-react/dist/esm/icons/chevron-down";
import { Collapsible } from "@thock/ui/components/application/collapsible/collapsible";
import {
  applyInterfaceTypography,
  normalizeFontSize,
  normalizeUiFontWeight,
  TYPOGRAPHY_DEFAULTS,
  type FontSizeField,
  type InterfaceTypographyPreferences,
  UI_FONT_WEIGHTS,
} from "@thock/workbench/features/settings/interface-typography";
import {
  applyFontPreferences,
  CUSTOM_FONT_VALUE,
  ensureCustomFontLoaded,
  fontErrorMessage,
  fontRole,
  isValidFontFamily,
  normalizeFontMode,
  type FontField,
  type FontPreferences,
} from "@thock/workbench/features/settings/font";
import { changeZoom, onZoomChange, readZoomPct, ZOOM_MAX, ZOOM_MIN, ZOOM_STEP } from "@thock/ipc/zoom";
import { PromptHistoryManager, PromptHistoryToggleRow } from "./PromptHistorySettings";
import { FileTreeHideIgnoredRow } from "./FileTreeHideIgnoredRow";
import { WindowTransparencyRows, type WindowChromePatch } from "./WindowTransparencyRows";
import {
  normalizeWindowOpacity,
  setWindowChromePreference,
  wantsTransparency,
} from "@thock/workbench/features/settings/window-chrome";
import { GithubAvatarsRow } from "./GithubAvatarsRow";
import { InterfacePrefsSection } from "./InterfacePrefsSection";
import { TextPrefsCard } from "./TextPrefsCard";
import { useChatStore } from "@thock/chat/features/chat/store";
import { applyChatColumnWidth, useChatColumnWidth } from "@thock/chat/features/chat/chat-column";
import {
  ensureNotificationPermission,
  updateCachedNotificationPreferences,
} from "@thock/chat/features/chat/notifications";
import {
  LANGUAGE_STORAGE_KEY,
  normalizeLanguagePreference,
  resolveLanguage,
} from "@thock/i18n";

export { LANGUAGE_STORAGE_KEY };

/** Width of the quiet row select (`variant="row"` draws the rest). */
const SELECT_TRIGGER = "w-auto";
/** Sidebar thread limit bounds (integers only). */
const THREAD_LIMIT_MIN = 1;
const THREAD_LIMIT_MAX = 30;
const THREAD_LIMIT_DEFAULT = 5;
/** Interface zoom presets: every step between the bounds so a percent set
 *  from the status bar or a shortcut always matches a select item. */
const ZOOM_PRESETS: number[] = [];
for (let v = ZOOM_MIN; v <= ZOOM_MAX; v += ZOOM_STEP) ZOOM_PRESETS.push(v);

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

/** App-settings state + persistence for the General page. Kept JSX-free so
 *  the component below only composes the cards. */
function useGeneralSettingsState() {
  const { t, i18n } = useTranslation();
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Raw digits while editing the thread limit; null = show the saved value.
  const [limitText, setLimitText] = useState<string | null>(null);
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

  const onThemeChange = (key: Key | null) => {
    if (key == null) return;
    onAppearanceChange({ theme: String(key) });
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

  const onTitlebarChange = (key: Key | null) => {
    if (!settings || key == null) return;
    const titlebar = String(key);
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

  const onLanguageChange = (key: Key | null) => {
    if (!settings || key == null) return;
    const language = normalizeLanguagePreference(String(key));
    setSettings({ ...settings, language });
    void i18n.changeLanguage(resolveLanguage(language));
    localStorage.setItem(LANGUAGE_STORAGE_KEY, language);
    void save({ language });
  };
  const commitThreadLimit = (n: number) => {
    if (!settings || n === settings.sidebarThreadLimit) return;
    setSettings({ ...settings, sidebarThreadLimit: n });
    useChatStore.getState().setThreadLimit(n);
    void save({ sidebarThreadLimit: n });
  };
  // Typing only edits the raw text; committing per keystroke would fire a
  // settings write per digit. Commit on blur or Enter instead.
  const onThreadLimitChange = (v: string) => {
    if (!settings) return;
    setLimitText(v.replace(/\D/g, ""));
  };
  const commitThreadLimitText = () => {
    if (settings && limitText) {
      const n = Number(limitText);
      commitThreadLimit(Math.min(THREAD_LIMIT_MAX, Math.max(THREAD_LIMIT_MIN, n)));
    }
    setLimitText(null);
  };
  const onThreadLimitKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Enter") {
      e.preventDefault();
      commitThreadLimitText();
      (e.target as HTMLElement).blur();
    }
  };

  const onSendShortcutChange = (key: Key | null) => {
    if (!settings || key == null) return;
    const composerSendShortcut = String(key);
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
  return {
    settings,
    error,
    limitText,
    decorated,
    fontBusy,
    onThemeChange,
    onAppearanceChange,
    onTitlebarChange,
    onWindowChromeChange,
    onLanguageChange,
    onThreadLimitChange,
    commitThreadLimitText,
    onThreadLimitKeyDown,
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

/** Appearance card: theme, Windows titlebar + restart, language, thread limit. */
function AppearanceCard({
  settings,
  limitText,
  decorated,
  fontBusy,
  onThemeChange,
  onAppearanceChange,
  onTitlebarChange,
  onWindowChromeChange,
  onLanguageChange,
  typographyBusy,
  onTypographyChange,
  onFontModeChange,
  onFontFilePick,
  onThreadLimitChange,
  onThreadLimitCommit,
  onThreadLimitKeyDown,
  onWideLayoutChange,
}: {
  settings: AppSettings;
  limitText: string | null;
  decorated: boolean | null;
  fontBusy: FontField | null;
  onThemeChange: (key: Key | null) => void;
  onAppearanceChange: (patch: Partial<AppearanceSettings>) => void;
  onTitlebarChange: (key: Key | null) => void;
  onWindowChromeChange: (patch: WindowChromePatch) => void;
  onLanguageChange: (key: Key | null) => void;
  typographyBusy: boolean;
  onTypographyChange: (patch: InterfaceTypographyPreferences) => Promise<void>;
  onFontModeChange: (field: FontField, value: string) => Promise<boolean>;
  onFontFilePick: (field: FontField) => Promise<boolean>;
  onThreadLimitChange: (value: string) => void;
  onThreadLimitCommit: () => void;
  onThreadLimitKeyDown: (event: KeyboardEvent) => void;
  onWideLayoutChange: (wide: boolean) => void;
}) {
  const { t } = useTranslation();
  // The chat column width step lives in localStorage (same pattern as UI
  // zoom), not in AppSettings:
  // it only drives a frontend CSS variable, applies instantly and needs no
  // round trip to Rust.
  const chatColumnWidth = useChatColumnWidth();
  const onChatColumnWidthChange = (next: number) => {
    applyChatColumnWidth(next);
  };
  return (
    <div className="flex w-full flex-col gap-2">
      <SettingsSectionLabel>{t("settings.appearance")}</SettingsSectionLabel>
      <SettingsCard>
        <SettingsRow
          anchor="theme"
          label={t("settings.themeMode")}
          description={t("settings.themeModeHint")}
        >
          <SegmentedControl
            label={t("settings.themeMode")}
            value={settings.theme}
            options={[
              { value: "light", label: t("settings.themeLight") },
              { value: "dark", label: t("settings.themeDark") },
              { value: "system", label: t("settings.themeSystem") },
            ]}
            onChange={onThemeChange}
          />
        </SettingsRow>
        <SettingsRow anchor="themeLight" label={t("settings.themeForLight")}>
          <ThemeSelect
            label={t("settings.themeForLight")}
            scheme="light"
            selectedId={settings.themeLight}
            classicName={t("settings.themeClassic")}
            onSelect={(themeLight) => onAppearanceChange({ themeLight })}
          />
        </SettingsRow>
        <SettingsRow anchor="themeDark" label={t("settings.themeForDark")}>
          <ThemeSelect
            label={t("settings.themeForDark")}
            scheme="dark"
            selectedId={settings.themeDark}
            classicName={t("settings.themeClassic")}
            onSelect={(themeDark) => onAppearanceChange({ themeDark })}
          />
        </SettingsRow>
        <SettingsRow anchor="replyFont" label={t("settings.replyFont")}>
          <Select
            aria-label={t("settings.replyFont")}
            selectedKey={settings.replyFont ?? "theme"}
            onSelectionChange={(key) => {
              if (key != null) onAppearanceChange({ replyFont: String(key) });
            }}
            variant="row"
            triggerClassName={SELECT_TRIGGER}
          >
            <SelectItem id="theme">{t("settings.replyFontTheme")}</SelectItem>
            <SelectItem id="sans">{t("settings.replyFontSans")}</SelectItem>
            <SelectItem id="serif">{t("settings.replyFontSerif")}</SelectItem>
            <SelectItem id="mono">{t("settings.replyFontMono")}</SelectItem>
          </Select>
        </SettingsRow>
        {IS_WINDOWS && !isWeb && (
          <SettingsRow
            anchor="titlebar"
            label={t("settings.titlebar")}
            description={t("settings.titlebarRestartHint")}
          >
            <div className="flex items-center gap-2">
              <Select
                aria-label={t("settings.titlebar")}
                selectedKey={settings.titlebar}
                onSelectionChange={onTitlebarChange}
                variant="row"
                triggerClassName={SELECT_TRIGGER}
              >
                <SelectItem id="native">{t("settings.titlebarNative")}</SelectItem>
                <SelectItem id="mac">{t("settings.titlebarMac")}</SelectItem>
              </Select>
              <KButton
                variant="secondary"
                size="md"
                disabled={
                  decorated === null || (settings.titlebar === "native") === decorated
                }
                onClick={() => void ipc.restartApp()}
              >
                {t("settings.restartNow")}
              </KButton>
            </div>
          </SettingsRow>
        )}
        {IS_LINUX && !isWeb && (
          <WindowTransparencyRows
            settings={settings}
            selectTriggerClassName={SELECT_TRIGGER}
            onChange={onWindowChromeChange}
          />
        )}
        <SettingsRow anchor="language" label={t("settings.language")}>
          <Select
            aria-label={t("settings.language")}
            selectedKey={normalizeLanguagePreference(settings.language)}
            onSelectionChange={onLanguageChange}
            variant="row"
            triggerClassName={SELECT_TRIGGER}
          >
            <SelectItem id="system">{t("settings.langSystem")}</SelectItem>
            <SelectItem id="it">{t("settings.langIt")}</SelectItem>
            <SelectItem id="en">{t("settings.langEn")}</SelectItem>
          </Select>
        </SettingsRow>
        <ZoomRow />
        <SettingsRow
          anchor="chatWideLayout"
          label={t("settings.chatWideLayout")}
          description={t("settings.chatWideLayoutDesc")}
        >
          <Switch
            size="sm"
            aria-label={t("settings.chatWideLayout")}
            isSelected={settings.chatWideLayout === true}
            onChange={onWideLayoutChange}
          />
        </SettingsRow>
        <SettingsRow
          anchor="chatColumnWidth"
          label={t("settings.chatColumnWidth")}
          description={t("settings.chatColumnWidthDesc")}
        >
          <Select
            aria-label={t("settings.chatColumnWidth")}
            selectedKey={String(chatColumnWidth)}
            onSelectionChange={(key) => onChatColumnWidthChange(Number(key))}
            variant="row"
            triggerClassName={SELECT_TRIGGER}
            isDisabled={settings.chatWideLayout === true}
          >
            <SelectItem id="750">{t("settings.chatColumnWidth750")}</SelectItem>
            <SelectItem id="960">{t("settings.chatColumnWidth960")}</SelectItem>
            <SelectItem id="1200">{t("settings.chatColumnWidth1200")}</SelectItem>
            <SelectItem id="0">{t("settings.chatColumnWidthFull")}</SelectItem>
          </Select>
        </SettingsRow>
        <FontFamilyRow
          anchor="fontFamily"
          label={t("settings.fontFamily")}
          value={settings.fontFamily ?? ""}
          filePath={settings.fontFile ?? ""}
          busy={fontBusy !== null || typographyBusy}
          onModeChange={(mode) => onFontModeChange("fontFamily", mode)}
          onPickFile={() => onFontFilePick("fontFamily")}
        />
        <FontFamilyRow
          anchor="codeFontFamily"
          label={t("settings.codeFontFamily")}
          description={t("settings.codeFontFamilyDesc")}
          value={settings.codeFontFamily ?? ""}
          filePath={settings.codeFontFile ?? ""}
          busy={fontBusy !== null || typographyBusy}
          onModeChange={(mode) => onFontModeChange("codeFontFamily", mode)}
          onPickFile={() => onFontFilePick("codeFontFamily")}
        />
        <SettingsRow anchor="sidebarThreadLimit" label={t("settings.sidebarThreadLimit")}>
          <Input
            aria-label={t("settings.sidebarThreadLimit")}
            size="small"
            className="w-20"
            inputClassName="text-center"
            inputMode="numeric"
            value={
              limitText ??
              String(settings.sidebarThreadLimit ?? THREAD_LIMIT_DEFAULT)
            }
            onChange={onThreadLimitChange}
            onBlur={onThreadLimitCommit}
            onKeyDown={onThreadLimitKeyDown}
          />
        </SettingsRow>
      </SettingsCard>
      <TypographyCard
        settings={settings}
        busy={typographyBusy || fontBusy !== null}
        onChange={onTypographyChange}
      />
    </div>
  );
}

function TypographyCard({
  settings,
  busy,
  onChange,
}: {
  settings: AppSettings;
  busy: boolean;
  onChange: (patch: InterfaceTypographyPreferences) => Promise<void>;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  return (
    <div className="mt-4">
      <div className="mb-2 flex items-center justify-between">
        <PlainButton
          data-setting-anchor="typographyAdvanced"
          aria-expanded={open}
          aria-controls="typography-advanced-panel"
          onClick={() => setOpen(!open)}
          className="flex cursor-pointer items-center gap-1 text-body-medium text-text-secondary"
        >
          {t("settings.typographyAdvanced")}
          <ChevronDown
            className={`size-4 transition-transform duration-150 ${open ? "rotate-180" : ""}`}
            aria-hidden
          />
        </PlainButton>
        <KButton variant="ghost" size="md" disabled={busy} onClick={() => void onChange(TYPOGRAPHY_DEFAULTS)}>
          {t("settings.typographyReset")}
        </KButton>
      </div>
      <Collapsible open={open} seconds={0.2}>
        <div id="typography-advanced-panel">
          <SettingsCard>
            {(["uiFontSize", "contentFontSize", "codeFontSize"] as const).map((field) => (
              <TypographySizeRow
                key={field}
                field={field}
                value={settings[field]}
                busy={busy}
                onChange={onChange}
              />
            ))}
            <SettingsRow
              anchor="uiFontWeight"
              label={t("settings.uiFontWeight")}
              description={t("settings.uiFontWeightDesc")}
            >
              <Select
                aria-label={t("settings.uiFontWeight")}
                selectedKey={normalizeUiFontWeight(settings.uiFontWeight)}
                isDisabled={busy}
                onSelectionChange={(key) => {
                  if (key != null) {
                    void onChange({ uiFontWeight: normalizeUiFontWeight(String(key)) });
                  }
                }}
                variant="row"
                triggerClassName={SELECT_TRIGGER}
              >
                {UI_FONT_WEIGHTS.map((value) => (
                  <SelectItem key={value} id={value}>
                    {t(`settings.uiFontWeight_${value}`)}
                  </SelectItem>
                ))}
              </Select>
            </SettingsRow>
          </SettingsCard>
        </div>
      </Collapsible>
    </div>
  );
}

function TypographySizeRow({
  field,
  value,
  busy,
  onChange,
}: {
  field: FontSizeField;
  value: number;
  busy: boolean;
  onChange: (patch: InterfaceTypographyPreferences) => Promise<void>;
}) {
  const { t } = useTranslation();
  const size = normalizeFontSize(field, value);
  const [text, setText] = useState(String(size));
  useEffect(() => setText(String(size)), [size]);
  const commit = () => {
    const next = Number(text);
    if (!text.trim() || normalizeFontSize(field, next) !== next) {
      setText(String(size));
      return;
    }
    if (next !== size) void onChange({ [field]: next });
  };
  return (
    <SettingsRow
      anchor={field}
      label={t(`settings.${field}`)}
      description={t(`settings.${field}Desc`)}
    >
      <div className="flex shrink-0 items-center gap-2">
        <Input
          aria-label={t(`settings.${field}`)}
          type="number"
          size="small"
          className="w-20"
          value={text}
          isDisabled={busy}
          onChange={setText}
          onBlur={commit}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              (event.target as HTMLInputElement).blur();
            } else if (event.key === "Escape") {
              setText(String(size));
            }
          }}
        />
        <span className="text-body-regular text-text-secondary">px</span>
      </div>
    </SettingsRow>
  );
}

/** Interface zoom select; shares the status bar's stored percent via the
 *  zoom-change event, so ± buttons, shortcuts and this row never disagree. */
function ZoomRow() {
  const { t } = useTranslation();
  const [pct, setPct] = useState(readZoomPct);
  useEffect(() => onZoomChange(setPct), []);
  return (
    <SettingsRow
      anchor="uiZoom"
      label={t("settings.uiZoom")}
      description={t("settings.uiZoomDesc")}
    >
      <Select
        aria-label={t("settings.uiZoom")}
        selectedKey={String(pct)}
        onSelectionChange={(key) => {
          if (key != null) changeZoom(Number(key));
        }}
        variant="row"
        triggerClassName={SELECT_TRIGGER}
      >
        {ZOOM_PRESETS.map((value) => (
          <SelectItem key={value} id={String(value)} textValue={`${value}%`}>
            {value}%
          </SelectItem>
        ))}
      </Select>
    </SettingsRow>
  );
}

/** Uploaded files and typed family lists are separate choices. Empty pending
 *  choices stay local until a file or valid family has been saved. */
function FontFamilyRow({
  anchor,
  label,
  description,
  value,
  filePath,
  busy,
  onModeChange,
  onPickFile,
}: {
  anchor: string;
  label: string;
  description?: string;
  value: string;
  filePath: string;
  busy: boolean;
  onModeChange: (value: string) => Promise<boolean>;
  onPickFile: () => Promise<boolean>;
}) {
  const { t } = useTranslation();
  const normalized = normalizeFontMode(value);
  const uploaded = normalized === CUSTOM_FONT_VALUE;
  const savedText = uploaded ? "" : normalized;
  const savedMode = uploaded ? "custom" : normalized ? "family" : "default";
  const [pendingMode, setPendingMode] = useState<"custom" | "family" | null>(null);
  const [text, setText] = useState(savedText);
  const [invalid, setInvalid] = useState(false);
  useEffect(() => {
    setText(savedText);
    setInvalid(false);
    setPendingMode(null);
  }, [savedText, uploaded]);
  const mode = pendingMode ?? savedMode;
  const commit = async () => {
    if (mode !== "family" || text.trim() === savedText) return;
    if (text.trim() === CUSTOM_FONT_VALUE || text.trim() === "system" || !isValidFontFamily(text)) {
      setInvalid(true);
      return;
    }
    const saved = await onModeChange(text.trim());
    if (!saved) setText(savedText);
    else setPendingMode(null);
  };

  return (
    <SettingsRow anchor={anchor} label={label} description={description}>
      <div className="flex w-72 max-w-[60%] shrink-0 flex-col items-end">
        <Select
          aria-label={label}
          selectedKey={mode}
          isDisabled={busy}
          onSelectionChange={(key) => {
            if (key == null) return;
            setInvalid(false);
            if (key === "family") {
              setPendingMode("family");
            } else if (key === "custom") {
              setPendingMode("custom");
              if (filePath && !uploaded) {
                void onModeChange(CUSTOM_FONT_VALUE).then((saved) => {
                  // On save failure, fall back to the option actually in effect, same
                  // as the default branch.
                  if (!saved) setPendingMode(null);
                });
              }
            } else {
              setPendingMode(null);
              setText("");
              void onModeChange("");
            }
          }}
          variant="row"
          triggerClassName={SELECT_TRIGGER}
        >
          <SelectItem id="default">{t("settings.fontDefault")}</SelectItem>
          {(!isWeb || uploaded) && (
            <SelectItem id="custom" isDisabled={isWeb}>
              {t("settings.fontCustom")}
            </SelectItem>
          )}
          <SelectItem id="family">{t("settings.fontCustomFamily")}</SelectItem>
        </Select>
        <Collapsible open={mode === "family"} seconds={0.2} className="w-full">
          <div className="pt-2">
            <Input
              aria-label={`${label} font-family`}
              size="small"
              value={text}
              placeholder={t("settings.fontFamilyPlaceholder")}
              hint={invalid ? t("settings.fontFamilyInvalid") : undefined}
              isInvalid={invalid}
              isDisabled={busy || mode !== "family"}
              onChange={(next) => {
                setText(next);
                setInvalid(false);
              }}
              onBlur={() => void commit()}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  (event.target as HTMLInputElement).blur();
                } else if (event.key === "Escape") {
                  setText(savedText);
                  setInvalid(false);
                }
              }}
            />
          </div>
        </Collapsible>
        {!isWeb && (
          <Collapsible open={mode === "custom"} seconds={0.2} className="max-w-full">
            <div className="pt-2">
              <Button
                size="small"
                variant="secondary"
                leadingIcon={Upload}
                disabled={busy || mode !== "custom"}
                onClick={() => void onPickFile()}
              >
                <span className="block max-w-56 truncate" title={filePath || undefined}>
                  {filePath ? fileName(filePath) : t("settings.fontChooseFile")}
                </span>
              </Button>
            </div>
          </Collapsible>
        )}
      </div>
    </SettingsRow>
  );
}

/** Last path segment for the picker button label (both separators). */
function fileName(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).pop() ?? path;
}

/** Behavior card: composer send shortcut, thinking auto-collapse, prompt
 *  history, hiding Git-ignored files in the file tree. */
function BehaviorCard({
  settings,
  onSendShortcutChange,
  onThinkingAutoCollapseChange,
  onNotificationPrefChange,
}: {
  settings: AppSettings;
  onSendShortcutChange: (key: Key | null) => void;
  onThinkingAutoCollapseChange: (autoCollapse: boolean) => void;
  onNotificationPrefChange: (patch: Partial<AppSettings>) => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="flex w-full flex-col gap-2">
      <SettingsSectionLabel>{t("settings.behavior")}</SettingsSectionLabel>
      <SettingsCard>
        <SettingsRow anchor="sendShortcut" label={t("settings.sendShortcut")}>
          <Select
            aria-label={t("settings.sendShortcut")}
            selectedKey={settings.composerSendShortcut ?? "enter"}
            onSelectionChange={onSendShortcutChange}
            variant="row"
            triggerClassName={SELECT_TRIGGER}
          >
            <SelectItem id="enter">{t("settings.sendShortcutEnter")}</SelectItem>
            {/* macOS sends with ⌘+Enter, other platforms Ctrl+Enter
                (composer-editable reads metaKey || ctrlKey). */}
            <SelectItem id="cmdEnter">
              {t(navigator.platform.includes("Mac")
                ? "settings.sendShortcutCmdEnter"
                : "settings.sendShortcutCmdEnterCtrl")}
            </SelectItem>
          </Select>
        </SettingsRow>

        <SettingsRow
          anchor="thinkingAutoCollapse"
          label={t("settings.thinkingAutoCollapse")}
          description={t("settings.thinkingAutoCollapseDesc")}
        >
          <Switch
            size="sm"
            aria-label={t("settings.thinkingAutoCollapse")}
            isSelected={settings.thinkingAutoCollapse ?? true}
            onChange={onThinkingAutoCollapseChange}
          />
        </SettingsRow>
        <SettingsRow
          anchor="notifications"
          label={t("settings.notificationsEnabled")}
          description={t("settings.notificationsEnabledDesc")}
        >
          <Switch
            size="sm"
            aria-label={t("settings.notificationsEnabled")}
            isSelected={settings.notificationsEnabled ?? true}
            onChange={(enabled) => onNotificationPrefChange({ notificationsEnabled: enabled })}
          />
        </SettingsRow>
        {(settings.notificationsEnabled ?? true) && (
          <>
            {IS_WINDOWS && !isWeb && (
              <SettingsRow
                anchor="notificationSoundEnabled"
                label={t("settings.notificationSoundEnabled")}
                description={t("settings.notificationSoundEnabledDesc")}
              >
                <Switch
                  size="sm"
                  aria-label={t("settings.notificationSoundEnabled")}
                  isSelected={settings.notificationSoundEnabled ?? false}
                  onChange={(enabled) => onNotificationPrefChange({ notificationSoundEnabled: enabled })}
                />
              </SettingsRow>
            )}
            <SettingsRow
              anchor="notifyOnCompletion"
              label={t("settings.notifyOnCompletion")}
              description={t("settings.notifyOnCompletionDesc")}
            >
              <Switch
                size="sm"
                aria-label={t("settings.notifyOnCompletion")}
                isSelected={settings.notifyOnCompletion ?? true}
                onChange={(onCompletion) => onNotificationPrefChange({ notifyOnCompletion: onCompletion })}
              />
            </SettingsRow>
            <SettingsRow
              anchor="notifyOnQuestion"
              label={t("settings.notifyOnQuestion")}
              description={t("settings.notifyOnQuestionDesc")}
            >
              <Switch
                size="sm"
                aria-label={t("settings.notifyOnQuestion")}
                isSelected={settings.notifyOnQuestion ?? true}
                onChange={(onQuestion) => onNotificationPrefChange({ notifyOnQuestion: onQuestion })}
              />
            </SettingsRow>
            <SettingsRow
              anchor="notifyOnInterrupted"
              label={t("settings.notifyOnInterrupted")}
              description={t("settings.notifyOnInterruptedDesc")}
            >
              <Switch
                size="sm"
                aria-label={t("settings.notifyOnInterrupted")}
                isSelected={settings.notifyOnInterrupted ?? true}
                onChange={(onInterrupted) => onNotificationPrefChange({ notifyOnInterrupted: onInterrupted })}
              />
            </SettingsRow>
            <SettingsRow
              anchor="notifyOnError"
              label={t("settings.notifyOnError")}
              description={t("settings.notifyOnErrorDesc")}
            >
              <Switch
                size="sm"
                aria-label={t("settings.notifyOnError")}
                isSelected={settings.notifyOnError ?? true}
                onChange={(onError) => onNotificationPrefChange({ notifyOnError: onError })}
              />
            </SettingsRow>
            <SettingsRow
              anchor="notifyWhenUnfocusedOnly"
              label={t("settings.notifyWhenUnfocusedOnly")}
              description={t("settings.notifyWhenUnfocusedOnlyDesc")}
            >
              <Switch
                size="sm"
                aria-label={t("settings.notifyWhenUnfocusedOnly")}
                isSelected={settings.notifyWhenUnfocusedOnly ?? true}
                onChange={(unfocusedOnly) => onNotificationPrefChange({ notifyWhenUnfocusedOnly: unfocusedOnly })}
              />
            </SettingsRow>
          </>
        )}
        <PromptHistoryToggleRow />
        <FileTreeHideIgnoredRow />
        <GithubAvatarsRow />
      </SettingsCard>
    </div>
  );
}

/** General page: appearance (theme/language/thread limit) + behavior
 *  (composer send shortcut). */
export function GeneralSection() {
  const { t } = useTranslation();
  const {
    settings,
    error,
    limitText,
    decorated,
    onThemeChange,
    onAppearanceChange,
    onTitlebarChange,
    onWindowChromeChange,
    onLanguageChange,
    onThreadLimitChange,
    commitThreadLimitText,
    onThreadLimitKeyDown,
    onSendShortcutChange,
    onThinkingAutoCollapseChange,
    onWideLayoutChange,
    fontBusy,
    typographyBusy,
    onTypographyChange,
    onFontModeChange,
    onFontFilePick,
    onNotificationPrefChange,
  } = useGeneralSettingsState();
  return (
    <div className="flex w-full flex-col gap-8">
      {error && (
        <p role="alert" className="text-body-regular text-text-error-primary">
          {t("common.error")}: {error}
        </p>
      )}
      {!settings && !error && (
        <p className="text-body-regular text-text-tertiary">{t("common.loading")}</p>
      )}
      {settings && (
        <AppearanceCard
          settings={settings}
          limitText={limitText}
          decorated={decorated}
          fontBusy={fontBusy}
          onThemeChange={onThemeChange}
          onAppearanceChange={onAppearanceChange}
          onTitlebarChange={onTitlebarChange}
          onWindowChromeChange={onWindowChromeChange}
          onLanguageChange={onLanguageChange}
          typographyBusy={typographyBusy}
          onTypographyChange={onTypographyChange}
          onFontModeChange={onFontModeChange}
          onFontFilePick={onFontFilePick}
          onThreadLimitChange={onThreadLimitChange}
          onThreadLimitCommit={commitThreadLimitText}
          onThreadLimitKeyDown={onThreadLimitKeyDown}
          onWideLayoutChange={onWideLayoutChange}
        />
      )}
      {/* Local display preferences: no AppSettings round trip, so no wait. */}
      <InterfacePrefsSection selectTriggerClassName={SELECT_TRIGGER} />
      {settings && (
        <div className="flex flex-col gap-3">
          <SettingsSectionLabel>{t("settings.text")}</SettingsSectionLabel>
          <TextPrefsCard
            settings={settings}
            busy={typographyBusy || fontBusy !== null}
            triggerClassName={SELECT_TRIGGER}
            onFontModeChange={onFontModeChange}
            onTypographyChange={onTypographyChange}
          />
        </div>
      )}
      {settings && (
        <BehaviorCard
          settings={settings}
          onSendShortcutChange={onSendShortcutChange}
          onThinkingAutoCollapseChange={onThinkingAutoCollapseChange}
          onNotificationPrefChange={onNotificationPrefChange}
        />
      )}
      {settings && <PromptHistoryManager />}
    </div>
  );
}
