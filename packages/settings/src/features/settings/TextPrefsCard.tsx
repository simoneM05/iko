import { useCallback, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { ipc } from "@thock/ipc/ipc";
import { isWeb } from "@thock/ipc/platform";
import type { AppSettings } from "@thock/ipc/ipc";
import { Select, SelectItem, SelectSection } from "@thock/ui/components/base/select/select";
import { SettingsCard, SettingsRow } from "@thock/ui/components/application/settings/settings-rows";
import { CUSTOM_FONT_VALUE, normalizeFontMode, type FontField } from "@thock/workbench/features/settings/font";
import {
  TYPOGRAPHY_DEFAULTS,
  normalizeFontSize,
  type InterfaceTypographyPreferences,
} from "@thock/workbench/features/settings/interface-typography";

/** Families shipped with the app (@fontsource, apps/desktop/src/index.css). */
export const BUNDLED_UI_FONTS = ["IBM Plex Sans Variable", "Inter Variable", "Inter Tight Variable", "Geist Variable", "Manrope Variable", "Space Grotesk Variable"];
export const BUNDLED_CODE_FONTS = ["IBM Plex Mono", "JetBrains Mono Variable", "Fira Code Variable", "Geist Mono Variable", "Roboto Mono Variable"];

/** UI text sizes offered here: AppSettings.uiFontSize, 16 = the kit's 13px. */
export const UI_SIZE_STEPS = [14, 15, 16, 17, 18, 20] as const;

type SystemFont = { family: string; monospace: boolean };

/** Label without the @fontsource "Variable" suffix. */
function displayName(family: string): string {
  return family.replace(/ Variable$/, "");
}

/** CSS value for one family name (quoted: names may hold spaces or digits). */
function cssFamily(family: string): string {
  return JSON.stringify(family);
}

/** The saved value back to the family name shown in the picker. */
export function familyOf(value: string): string {
  const mode = normalizeFontMode(value);
  if (!mode || mode === CUSTOM_FONT_VALUE) return mode;
  const first = mode.split(",")[0]?.trim() ?? "";
  return first.replace(/^["']|["']$/g, "");
}

/**
 * Settings › General › Text: the UI font, the code font (bundled ones and
 * the ones installed on this computer) and the text size. Saves through the
 * same path as the Advanced typography rows, so both stay in step; the
 * installed list is read only when a picker is first pointed at.
 */
export function TextPrefsCard(props: {
  settings: AppSettings;
  busy: boolean;
  triggerClassName?: string;
  onFontModeChange: (field: FontField, value: string) => Promise<boolean>;
  onTypographyChange: (patch: InterfaceTypographyPreferences) => void | Promise<void>;
}) {
  const { t } = useTranslation();
  const [systemFonts, setSystemFonts] = useState<SystemFont[] | null>(null);
  const requested = useRef(false);
  const loadSystemFonts = useCallback(() => {
    if (requested.current || isWeb) return;
    requested.current = true;
    ipc
      .listSystemFonts()
      .then(setSystemFonts)
      .catch(() => setSystemFonts([]));
  }, []);

  const uiSize = normalizeFontSize("uiFontSize", props.settings.uiFontSize);
  const sizes = UI_SIZE_STEPS.includes(uiSize as (typeof UI_SIZE_STEPS)[number]) ? UI_SIZE_STEPS : [...UI_SIZE_STEPS, uiSize].sort((a, b) => a - b);

  return (
    <SettingsCard>
      <FontRow
        anchor="textUiFont"
        label={t("settings.textUiFont")}
        description={t("settings.textUiFontHint")}
        value={props.settings.fontFamily ?? ""}
        bundled={BUNDLED_UI_FONTS}
        installed={systemFonts?.filter((f) => !f.monospace).map((f) => f.family) ?? null}
        busy={props.busy}
        triggerClassName={props.triggerClassName}
        onWantInstalled={loadSystemFonts}
        onChange={(value) => void props.onFontModeChange("fontFamily", value)}
      />
      <FontRow
        anchor="textCodeFont"
        label={t("settings.textCodeFont")}
        description={t("settings.textCodeFontHint")}
        value={props.settings.codeFontFamily ?? ""}
        bundled={BUNDLED_CODE_FONTS}
        installed={systemFonts?.filter((f) => f.monospace).map((f) => f.family) ?? null}
        busy={props.busy}
        triggerClassName={props.triggerClassName}
        onWantInstalled={loadSystemFonts}
        onChange={(value) => void props.onFontModeChange("codeFontFamily", value)}
      />
      <SettingsRow anchor="textUiSize" label={t("settings.textUiSize")} description={t("settings.textUiSizeHint")}>
        <Select
          aria-label={t("settings.textUiSize")}
          selectedKey={String(uiSize)}
          isDisabled={props.busy}
          onSelectionChange={(key) => {
            if (key != null) void props.onTypographyChange({ uiFontSize: Number(key) });
          }}
          variant="row"
          triggerClassName={props.triggerClassName}
        >
          {sizes.map((size) => (
            <SelectItem key={size} id={String(size)} textValue={`${Math.round((size / TYPOGRAPHY_DEFAULTS.uiFontSize) * 100)}%`}>
              <span className="k-tnum">{Math.round((size / TYPOGRAPHY_DEFAULTS.uiFontSize) * 100)}%</span>
              {size === TYPOGRAPHY_DEFAULTS.uiFontSize && <span className="ml-1.5 text-fg-3">{t("settings.textDefault")}</span>}
            </SelectItem>
          ))}
        </Select>
      </SettingsRow>
    </SettingsCard>
  );
}

function FontRow(props: {
  anchor: string;
  label: string;
  description: string;
  value: string;
  bundled: string[];
  installed: string[] | null;
  busy: boolean;
  triggerClassName?: string;
  onWantInstalled: () => void;
  onChange: (value: string) => void;
}) {
  const { t } = useTranslation();
  const current = familyOf(props.value);
  // The saved family may be one the lists do not hold (typed by hand in
  // Advanced, an uploaded file, or a font since uninstalled): keep it listed.
  const known = new Set([...props.bundled, ...(props.installed ?? [])]);
  const extra = current && !known.has(current) ? current : null;
  const option = (family: string, label: ReactNode = displayName(family)) => (
    <SelectItem key={family} id={family} textValue={displayName(family)}>
      <span style={{ fontFamily: `${cssFamily(family)}, system-ui` }}>{label}</span>
    </SelectItem>
  );
  return (
    <SettingsRow anchor={props.anchor} label={props.label} description={props.description}>
      <div onPointerEnter={props.onWantInstalled} onFocusCapture={props.onWantInstalled}>
        <Select
          aria-label={props.label}
          selectedKey={current || "default"}
          isDisabled={props.busy}
          onSelectionChange={(key) => {
            if (key == null) return;
            const id = String(key);
            if (id === "default") props.onChange("");
            else if (id === CUSTOM_FONT_VALUE) props.onChange(CUSTOM_FONT_VALUE);
            else props.onChange(cssFamily(id));
          }}
          variant="row"
          triggerClassName={props.triggerClassName}
        >
          <SelectItem id="default">{t("settings.textDefault")}</SelectItem>
          {extra === CUSTOM_FONT_VALUE ? <SelectItem id={CUSTOM_FONT_VALUE}>{t("settings.textUploaded")}</SelectItem> : extra && option(extra)}
          <SelectSection title={t("settings.textBundled")}>{props.bundled.map((family) => option(family))}</SelectSection>
          <SelectSection title={t("settings.textInstalled")}>
            {props.installed === null ? (
              <SelectItem id="__loading" isDisabled>
                {!isWeb ? t("common.loading") : t("settings.textInstalledDesktopOnly")}
              </SelectItem>
            ) : props.installed.length === 0 ? (
              <SelectItem id="__none" isDisabled>
                {t("settings.textInstalledNone")}
              </SelectItem>
            ) : (
              props.installed.map((family) => option(family))
            )}
          </SelectSection>
        </Select>
      </div>
    </SettingsRow>
  );
}
