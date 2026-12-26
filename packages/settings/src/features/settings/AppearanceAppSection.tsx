import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { ipc, type AppSettings } from "@thock/ipc";
import { IS_LINUX, IS_WINDOWS, isWeb } from "@thock/ipc/platform";
import { changeZoom, onZoomChange, readZoomPct, ZOOM_MAX, ZOOM_MIN, ZOOM_STEP } from "@thock/ipc/zoom";
import { CLASSIC_THEME_ID } from "@thock/themes/theme";
import type { ThockScheme, ThockTheme } from "@thock/themes/thock-themes";
import { TYPOGRAPHY_DEFAULTS } from "@thock/workbench/features/settings/interface-typography";
import { wantsTransparency, WINDOW_OPACITY_DEFAULT } from "@thock/workbench/features/settings/window-chrome";
import { PILL, Segments } from "@thock/ui/components/application/settings/page-kit";
import { SettingsRow, useSettingsAnchorFlash } from "@thock/ui/components/application/settings/settings-rows";
import { Select, SelectItem } from "@thock/ui/components/base/select/select";
import { cn } from "@thock/ui/shadcn/utils";
import { setUiPref, UI_PREFS_DEFAULTS, useUiPrefs } from "@thock/ui/kit/ui-prefs";
import { AppPreview } from "./AppPreview";
import { AdvancedTypography } from "./AdvancedTypography";
import { BUNDLED_UI_FONTS, FontRow, useInstalledFonts } from "./FontRow";
import { PrefCard, PrefGroup, PrefPage, ResetTab, ROW_SELECT, SegmentRow, SelectRow } from "./pref-rows";
import { ThemeGallery } from "./ThemePicker";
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
  const [pointed, setPointed] = useState<ThockTheme | null>(null);
  const themeFlash = useSettingsAnchorFlash("theme");
  const { settings } = app;
  if (!settings) {
    return (
      <PrefPage error={app.error}>
        <AppPreview tab="appearance" settings={null} />
      </PrefPage>
    );
  }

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

  const mode: ThemeMode = settings.theme === "light" || settings.theme === "dark" ? settings.theme : "system";
  const gallery = (scheme: ThockScheme) => (
    <ThemeGallery
      label={t(scheme === "light" ? "prefs.look.whenLight" : "prefs.look.whenDark")}
      scheme={scheme}
      selectedId={scheme === "light" ? settings.themeLight : settings.themeDark}
      onPreview={setPointed}
      onSelect={(id) => app.onAppearanceChange(scheme === "light" ? { themeLight: id } : { themeDark: id })}
    />
  );

  return (
    <PrefPage error={app.error}>
      <AppPreview tab="appearance" settings={settings} theme={pointed} />

      <section className="flex flex-col gap-3">
        <div
          data-setting-anchor="theme"
          className={cn("flex flex-wrap items-center justify-between gap-3 rounded-xl", themeFlash && "ring-2 ring-border-focus-ring ring-offset-4 ring-offset-sheet")}
        >
          <h2 className="text-heading">{t("prefs.look.theme")}</h2>
          <Segments<ThemeMode>
            label={t("pages.simple.look.scheme")}
            value={mode}
            options={[
              { value: "light", label: t("settings.themeLight") },
              { value: "dark", label: t("settings.themeDark") },
              { value: "system", label: t("prefs.asSystem") },
            ]}
            onChange={(theme) => app.onAppearanceChange({ theme })}
          />
        </div>
        {mode !== "system" ? (
          gallery(mode)
        ) : (
          (["light", "dark"] as const).map((scheme) => (
            <div key={scheme} className="flex flex-col gap-2.5 not-last:mb-2">
              <p className="text-ui text-muted-foreground">
                {t(scheme === "light" ? "prefs.look.whenLight" : "prefs.look.whenDark")}
              </p>
              {gallery(scheme)}
            </div>
          ))
        )}
      </section>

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
          <SegmentRow
            anchor="sidebarDensity"
            label={t("prefs.look.density")}
            value={prefs.sidebarDensity}
            options={[
              { id: "compact", label: t("prefs.look.compact") },
              { id: "cozy", label: t("prefs.look.cozy") },
            ]}
            onChange={(id) => setUiPref("sidebarDensity", id)}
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
                  triggerClassName={ROW_SELECT}
                >
                  <SelectItem id="native">{t("settings.titlebarNative")}</SelectItem>
                  <SelectItem id="mac">{t("settings.titlebarMac")}</SelectItem>
                </Select>
                <button
                  type="button"
                  className={PILL}
                  disabled={app.decorated === null || (settings.titlebar === "native") === app.decorated}
                  onClick={() => void ipc.restartApp()}
                >
                  {t("settings.restartNow")}
                </button>
              </div>
            </SettingsRow>
          )}
          {ownsWindow && (
            <WindowTransparencyRows
              settings={settings}
              selectTriggerClassName={ROW_SELECT}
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
