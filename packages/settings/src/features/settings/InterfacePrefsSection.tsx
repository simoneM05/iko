import { useTranslation } from "react-i18next";
import { Select, SelectItem } from "@thock/ui/components/base/select/select";
import { Switch } from "@thock/ui/components/base/switch/switch";
import {
  SettingsCard,
  SettingsRow,
  SettingsSectionLabel,
} from "@thock/ui/components/application/settings/settings-rows";
import { setUiPref, useUiPrefs, type UiPrefs } from "@thock/ui/kit/ui-prefs";
import { Icon } from "@thock/ui/kit/primitives";

/**
 * Settings › General › Interface: how much chrome surrounds the
 * conversation. Minimal by default (ui-prefs.ts); each row turns one part
 * back on. Stored locally, applied at once, nothing to save.
 */
export function InterfacePrefsSection({ selectTriggerClassName }: { selectTriggerClassName?: string }) {
  const { t } = useTranslation();
  const prefs = useUiPrefs();
  return (
    <div className="flex flex-col gap-3">
      <SettingsSectionLabel>{t("settings.interface")}</SettingsSectionLabel>
      <SettingsCard>
        <SettingsRow
          anchor="uiStatusBar"
          label={t("settings.uiStatusBar")}
          description={t("settings.uiStatusBarHint")}
        >
          <Select
            aria-label={t("settings.uiStatusBar")}
            selectedKey={prefs.statusBar}
            onSelectionChange={(key) => {
              if (key != null) setUiPref("statusBar", String(key) as UiPrefs["statusBar"]);
            }}
            variant="row"
            triggerClassName={selectTriggerClassName}
          >
            <SelectItem id="essential">{t("settings.uiStatusBarEssential")}</SelectItem>
            <SelectItem id="full">{t("settings.uiStatusBarFull")}</SelectItem>
            <SelectItem id="hidden">{t("settings.uiStatusBarHidden")}</SelectItem>
          </Select>
        </SettingsRow>
        <SettingsRow anchor="uiIconPack" label={t("settings.uiIconPack")} description={t("settings.uiIconPackHint")}>
          <div className="flex items-center gap-3">
            <span className="flex items-center gap-1.5 text-fg-2" aria-hidden>
              <Icon name="conversation" />
              <Icon name="files" />
              <Icon name="settings" />
            </span>
            <Select
              aria-label={t("settings.uiIconPack")}
              selectedKey={prefs.iconPack}
              onSelectionChange={(key) => {
                if (key != null) setUiPref("iconPack", String(key) as UiPrefs["iconPack"]);
              }}
              variant="row"
              triggerClassName={selectTriggerClassName}
            >
              <SelectItem id="lucide">Lucide</SelectItem>
              <SelectItem id="phosphor">Phosphor</SelectItem>
              <SelectItem id="tabler">Tabler</SelectItem>
            </Select>
          </div>
        </SettingsRow>
        <SettingsRow anchor="uiTopBarDetails" label={t("settings.uiTopBarDetails")}>
          <Switch
            size="sm"
            aria-label={t("settings.uiTopBarDetails")}
            isSelected={prefs.topBarDetails}
            onChange={(on) => setUiPref("topBarDetails", on)}
          />
        </SettingsRow>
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
