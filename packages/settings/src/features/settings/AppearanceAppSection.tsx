import { useEffect, useState, type CSSProperties } from "react";
import { useTranslation } from "react-i18next";
import { ipc, type AppSettings } from "@thock/ipc";
import { IS_LINUX, IS_WINDOWS, isWeb } from "@thock/ipc/platform";
import { changeZoom, onZoomChange, readZoomPct, ZOOM_MAX, ZOOM_MIN, ZOOM_STEP } from "@thock/ipc/zoom";
import { CLASSIC_THEME_ID, normalizeThemeId, themesForScheme } from "@thock/themes/theme";
import type { ThockScheme } from "@thock/themes/thock-themes";
import { TYPOGRAPHY_DEFAULTS } from "@thock/workbench/features/settings/interface-typography";
import { wantsTransparency, WINDOW_OPACITY_DEFAULT } from "@thock/workbench/features/settings/window-chrome";
import { SettingsRow } from "@thock/ui/components/application/settings/settings-rows";
import { Select, SelectItem } from "@thock/ui/components/base/select/select";
import { Button as KButton } from "@thock/ui/kit/primitives";
import { setUiPref, UI_PREFS_DEFAULTS, useUiPrefs, type UiPrefs } from "@thock/ui/kit/ui-prefs";
import { AdvancedTypography } from "./AdvancedTypography";
import { BUNDLED_UI_FONTS, FontRow, useInstalledFonts } from "./FontRow";
import { PickCards, PrefCard, PrefGroup, PrefPage, QUIET_SELECT, ResetTab, SelectRow } from "./pref-rows";
import { ThemeSelect } from "./ThemePicker";
import { useAppSettings } from "./use-app-settings";
import { WindowTransparencyRows } from "./WindowTransparencyRows";

/** Every step between the bounds, so a percent set with a shortcut always
 *  matches an option. */
const ZOOM_PRESETS: number[] = [];
for (let v = ZOOM_MIN; v <= ZOOM_MAX; v += ZOOM_STEP) ZOOM_PRESETS.push(v);

type ThemeMode = "light" | "dark" | "system";

const DEFAULTS = {
  theme: "system",
  themeLight: CLASSIC_THEME_ID,
  themeDark: CLASSIC_THEME_ID,
  fontFamily: "",
  codeFontFamily: "",
  uiFontSize: TYPOGRAPHY_DEFAULTS.uiFontSize,
  codeFontSize: TYPOGRAPHY_DEFAULTS.codeFontSize,
  uiFontWeight: TYPOGRAPHY_DEFAULTS.uiFontWeight,
} satisfies Partial<AppSettings>;

/** Appearance › App: theme, font, zoom and the window. */
export function AppearanceAppSection() {
  const { t } = useTranslation();
  const app = useAppSettings();
  const prefs = useUiPrefs();
  const [zoom, setZoom] = useState(readZoomPct);
  // The status bar and the shortcuts change it too.
  useEffect(() => onZoomChange(setZoom), []);
  const installed = useInstalledFonts();
  const { settings } = app;
  if (!settings) return <PrefPage error={app.error}>{null}</PrefPage>;

  const busy = app.typographyBusy || app.fontBusy !== null;
  const ownsWindow = IS_LINUX && !isWeb;
  const changed =
    (Object.keys(DEFAULTS) as (keyof typeof DEFAULTS)[]).some(
      (key) => (settings[key] ?? DEFAULTS[key]) !== DEFAULTS[key],
    ) ||
    zoom !== 100 ||
    prefs.sidebarDensity !== UI_PREFS_DEFAULTS.sidebarDensity ||
    (ownsWindow &&
      (wantsTransparency(settings) || (settings.windowOpacity ?? WINDOW_OPACITY_DEFAULT) !== WINDOW_OPACITY_DEFAULT));

  return (
    <PrefPage error={app.error}>
      <PrefGroup title={t("prefs.look.theme")}>
        <PickCards<ThemeMode>
          anchor="theme"
          label={t("prefs.look.theme")}
          value={settings.theme === "light" || settings.theme === "dark" ? settings.theme : "system"}
          cards={[
            {
              value: "light",
              label: t("settings.themeLight"),
              picture: <ThemePicture scheme="light" id={settings.themeLight} />,
            },
            {
              value: "dark",
              label: t("settings.themeDark"),
              picture: <ThemePicture scheme="dark" id={settings.themeDark} />,
            },
            {
              value: "system",
              label: t("prefs.asSystem"),
              picture: (
                <>
                  <ThemePicture scheme="light" id={settings.themeLight} />
                  <span className="absolute inset-0 [clip-path:inset(0_0_0_50%)]">
                    <ThemePicture scheme="dark" id={settings.themeDark} />
                  </span>
                </>
              ),
            },
          ]}
          onChange={(theme) => app.onAppearanceChange({ theme })}
        />
        <PrefCard>
          <SettingsRow anchor="themeLight" label={t("prefs.look.whenLight")}>
            <ThemeSelect
              label={t("prefs.look.whenLight")}
              scheme="light"
              selectedId={settings.themeLight}
              classicName={t("settings.themeClassic")}
              onSelect={(themeLight) => app.onAppearanceChange({ themeLight })}
            />
          </SettingsRow>
          <SettingsRow anchor="themeDark" label={t("prefs.look.whenDark")}>
            <ThemeSelect
              label={t("prefs.look.whenDark")}
              scheme="dark"
              selectedId={settings.themeDark}
              classicName={t("settings.themeClassic")}
              onSelect={(themeDark) => app.onAppearanceChange({ themeDark })}
            />
          </SettingsRow>
        </PrefCard>
      </PrefGroup>

      <PrefGroup title={t("prefs.look.window")}>
        <PrefCard>
          <FontRow
            anchor="textUiFont"
            label={t("prefs.look.font")}
            value={settings.fontFamily ?? ""}
            bundled={BUNDLED_UI_FONTS}
            installed={installed.families(false)}
            busy={busy}
            onWantInstalled={installed.load}
            onChange={(value) => void app.onFontModeChange("fontFamily", value)}
          />
          <SelectRow
            anchor="uiZoom"
            label={t("prefs.look.zoom")}
            value={String(zoom)}
            options={ZOOM_PRESETS.map((value) => ({ id: String(value), label: `${value}%` }))}
            onChange={(id) => changeZoom(Number(id))}
          />
          <SelectRow
            anchor="sidebarDensity"
            label={t("prefs.look.density")}
            value={prefs.sidebarDensity}
            options={[
              { id: "compact", label: t("prefs.look.compact") },
              { id: "cozy", label: t("prefs.look.cozy") },
            ]}
            onChange={(id) => setUiPref("sidebarDensity", id as UiPrefs["sidebarDensity"])}
          />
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
                  onSelectionChange={app.onTitlebarChange}
                  variant="row"
                  triggerClassName={QUIET_SELECT}
                >
                  <SelectItem id="native">{t("settings.titlebarNative")}</SelectItem>
                  <SelectItem id="mac">{t("settings.titlebarMac")}</SelectItem>
                </Select>
                <KButton
                  variant="secondary"
                  size="md"
                  disabled={app.decorated === null || (settings.titlebar === "native") === app.decorated}
                  onClick={() => void ipc.restartApp()}
                >
                  {t("settings.restartNow")}
                </KButton>
              </div>
            </SettingsRow>
          )}
          {ownsWindow && (
            <WindowTransparencyRows
              settings={settings}
              selectTriggerClassName={QUIET_SELECT}
              onChange={app.onWindowChromeChange}
            />
          )}
        </PrefCard>
      </PrefGroup>

      <AdvancedTypography
        settings={settings}
        busy={busy}
        onChange={app.onTypographyChange}
        onFontModeChange={app.onFontModeChange}
        onFontFilePick={app.onFontFilePick}
      />

      <ResetTab
        show={changed}
        label={t("prefs.look.reset")}
        onReset={() => {
          app.onLookReset({
            ...DEFAULTS,
            ...(ownsWindow ? { windowTransparency: false, windowOpacity: WINDOW_OPACITY_DEFAULT } : {}),
          });
          changeZoom(100);
          setUiPref("sidebarDensity", UI_PREFS_DEFAULTS.sidebarDensity);
        }}
      />
    </PrefPage>
  );
}

/**
 * A small window drawn with a theme's own colours. The theme may not be the
 * active one, so they arrive as local CSS variables (the one exception to
 * inline styles) and the utilities read them.
 */
function ThemePicture({ scheme, id }: { scheme: ThockScheme; id: string | undefined }) {
  const current = normalizeThemeId(id, scheme);
  const theme = themesForScheme(scheme).find((entry) => entry.id === current);
  if (!theme) return null;
  const { tokens } = theme;
  const vars = {
    "--t-side": tokens.side,
    "--t-surface": tokens.surface,
    "--t-raised": tokens.raised,
    "--t-bubble": tokens.bubble,
    "--t-sel": tokens.sel,
    "--t-text": tokens.text,
    "--t-line": tokens.line,
  } as CSSProperties;
  const bar = "block h-[5px] rounded-full bg-[var(--t-text)] opacity-30";
  return (
    <span style={vars} className="absolute inset-0 flex bg-[var(--t-side)]">
      <span className="flex w-[28%] flex-col gap-1.5 px-2 py-3">
        <span className="block h-[5px] w-4/5 rounded-full bg-[var(--t-sel)]" />
        <span className={`${bar} w-3/5`} />
        <span className={`${bar} w-[70%]`} />
      </span>
      <span className="my-1.5 mr-1.5 flex flex-1 flex-col gap-1.5 rounded-md bg-[var(--t-surface)] p-2.5 ring-1 ring-[var(--t-line)]">
        <span className="block h-[11px] w-[42%] self-end rounded-full bg-[var(--t-bubble)]" />
        <span className={`${bar} w-[82%]`} />
        <span className={`${bar} w-[58%]`} />
        <span className="flex-1" />
        <span className="flex h-[17px] items-center justify-end rounded-[5px] bg-[var(--t-raised)] px-1 ring-1 ring-[var(--t-line)]">
          <span className="block size-[9px] rounded-full bg-[var(--t-text)]" />
        </span>
      </span>
    </span>
  );
}
