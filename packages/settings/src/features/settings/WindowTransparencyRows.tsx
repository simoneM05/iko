import { useTranslation } from "react-i18next";

import { ipc, type AppSettings } from "@thock/ipc";
import { Select, SelectItem } from "@thock/ui/components/base/select/select";
import { Switch } from "@thock/ui/components/base/switch/switch";
import { SettingsRow } from "@thock/ui/components/application/settings/settings-rows";
import { Button as KButton } from "@thock/ui/kit/primitives";
import {
  normalizeWindowOpacity,
  paintsTranslucent,
  restartNeeded,
  useWindowChrome,
  wantsTransparency,
  WINDOW_OPACITY_PRESETS,
} from "@thock/workbench/features/settings/window-chrome";

export type WindowChromePatch = Pick<Partial<AppSettings>, "windowTransparency" | "windowOpacity">;

/**
 * Settings → General → Appearance, Linux desktop only (issue #79): window
 * transparency on/off and the frame's opacity. Off goes opaque at once; on
 * needs a restart when the window was built opaque. With no compositor the
 * window stays opaque whatever the switch says, and the row says why.
 */
export function WindowTransparencyRows({
  settings,
  selectTriggerClassName,
  onChange,
}: {
  settings: AppSettings;
  selectTriggerClassName: string;
  onChange: (patch: WindowChromePatch) => void;
}) {
  const { t } = useTranslation();
  const { chrome } = useWindowChrome();
  const wanted = wantsTransparency(settings);
  const opacity = normalizeWindowOpacity(settings.windowOpacity);
  const needsRestart = restartNeeded(wanted, chrome);
  const noCompositor = chrome !== null && !chrome.compositing;
  const description = noCompositor
    ? t("settings.windowTransparencyNoCompositor")
    : needsRestart
      ? t("settings.windowTransparencyRestartHint")
      : t("settings.windowTransparencyDesc");
  // A level saved outside the presets (hand-edited file) stays selectable.
  const levels = WINDOW_OPACITY_PRESETS.includes(opacity)
    ? WINDOW_OPACITY_PRESETS
    : [...WINDOW_OPACITY_PRESETS, opacity].sort((a, b) => a - b);

  return (
    <>
      <SettingsRow
        anchor="windowTransparency"
        label={t("settings.windowTransparency")}
        description={description}
      >
        <div className="flex items-center gap-2">
          {needsRestart && (
            <KButton variant="secondary" size="md" onClick={() => void ipc.restartApp()}>
              {t("settings.restartNow")}
            </KButton>
          )}
          <Switch
            size="sm"
            aria-label={t("settings.windowTransparency")}
            isSelected={wanted}
            onChange={(on) => onChange({ windowTransparency: on })}
          />
        </div>
      </SettingsRow>
      <SettingsRow
        anchor="windowOpacity"
        label={t("settings.windowOpacity")}
        description={t("settings.windowOpacityDesc")}
      >
        <Select
          aria-label={t("settings.windowOpacity")}
          selectedKey={String(opacity)}
          onSelectionChange={(key) => {
            if (key != null) onChange({ windowOpacity: normalizeWindowOpacity(Number(key)) });
          }}
          variant="row"
          triggerClassName={selectTriggerClassName}
          isDisabled={!paintsTranslucent(wanted, chrome)}
        >
          {levels.map((level) => (
            <SelectItem key={level} id={String(level)}>
              {t("settings.windowOpacityLevel", { value: level })}
            </SelectItem>
          ))}
        </Select>
      </SettingsRow>
    </>
  );
}
