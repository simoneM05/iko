import { useTranslation } from "react-i18next";
import { Switch } from "@thock/ui/components/base/switch/switch";
import {
  SettingsCard,
  SettingsRow,
  SettingsSectionLabel,
} from "@thock/ui/components/application/settings/settings-rows";
import { setUiPref, useUiPrefs } from "@thock/ui/kit/ui-prefs";

/**
 * Settings › General › Interface: how much chrome surrounds the
 * conversation. Minimal by default (ui-prefs.ts); each row turns one part
 * back on. Stored locally, applied at once, nothing to save.
 */
export function InterfacePrefsSection() {
  const { t } = useTranslation();
  const prefs = useUiPrefs();
  return (
    <div className="flex flex-col gap-3">
      <SettingsSectionLabel>{t("settings.interface")}</SettingsSectionLabel>
      <SettingsCard>
        <SettingsRow
          anchor="uiShortcutHints"
          label={t("settings.uiShortcutHints")}
          description={t("settings.uiShortcutHintsHint")}
        >
          <Switch
            size="sm"
            aria-label={t("settings.uiShortcutHints")}
            isSelected={prefs.shortcutHints === "always"}
            onChange={(on) => setUiPref("shortcutHints", on ? "always" : "hover")}
          />
        </SettingsRow>
        <SettingsRow
          anchor="uiComposerHints"
          label={t("settings.uiComposerHints")}
          description={t("settings.uiComposerHintsHint")}
        >
          <Switch
            size="sm"
            aria-label={t("settings.uiComposerHints")}
            isSelected={prefs.composerHints}
            onChange={(on) => setUiPref("composerHints", on)}
          />
        </SettingsRow>
      </SettingsCard>
    </div>
  );
}
