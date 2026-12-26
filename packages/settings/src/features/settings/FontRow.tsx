import { useCallback, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { ipc } from "@thock/ipc/ipc";
import { isWeb } from "@thock/ipc/platform";
import { Select, SelectItem, SelectSection } from "@thock/ui/components/base/select/select";
import { SettingsRow } from "@thock/ui/components/application/settings/settings-rows";
import { CUSTOM_FONT_VALUE, normalizeFontMode } from "@thock/workbench/features/settings/font";
import { ROW_SELECT } from "./pref-rows";

/** Families shipped with the app (@fontsource, apps/desktop/src/index.css). */
export const BUNDLED_UI_FONTS = ["IBM Plex Sans Variable", "Inter Variable", "Inter Tight Variable", "Geist Variable", "Manrope Variable", "Space Grotesk Variable"];
export const BUNDLED_CODE_FONTS = ["IBM Plex Mono", "JetBrains Mono Variable", "Fira Code Variable", "Geist Mono Variable", "Roboto Mono Variable"];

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

/** The fonts installed on this computer, read when a picker is first pointed
 *  at: listing them takes a moment and most visits never need it. */
export function useInstalledFonts() {
  const [fonts, setFonts] = useState<SystemFont[] | null>(null);
  const requested = useRef(false);
  const load = useCallback(() => {
    if (requested.current || isWeb) return;
    requested.current = true;
    ipc
      .listSystemFonts()
      .then(setFonts)
      .catch(() => setFonts([]));
  }, []);
  /** Family names, null while unknown. */
  const families = (monospace: boolean) =>
    fonts?.filter((font) => font.monospace === monospace).map((font) => font.family) ?? null;
  return { load, families };
}

/** A font picker: the bundled families, then the installed ones, each drawn
 *  in itself. */
export function FontRow(props: {
  anchor: string;
  label: string;
  value: string;
  bundled: string[];
  installed: string[] | null;
  busy: boolean;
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
    <SettingsRow anchor={props.anchor} label={props.label}>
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
          triggerClassName={`${ROW_SELECT} w-44`}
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
