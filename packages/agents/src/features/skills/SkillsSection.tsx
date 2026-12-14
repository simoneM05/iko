/**
 * Settings → Extensions → Skills: installed/local skill management (My Skills).
 * The pane loads its own data; the web bridge never dispatches the skills hub
 * commands, so a remote browser gets an explanation instead.
 */
import { useTranslation } from "react-i18next";
import { LocalOnlyNotice } from "@thock/ui/components/application/settings/local-only-notice";
import { isWeb } from "@thock/ipc/transport";
import { InstalledPane } from "./InstalledPane";

export function SkillsSection() {
  const { t } = useTranslation();

  // The web bridge never dispatches the skills hub commands (host file
  // management stays local); a remote browser gets an explanation, no dead UI.
  if (isWeb) {
    return <LocalOnlyNotice message={t("skills.desktopOnly")} />;
  }

  return (
    <div className="flex w-full flex-col gap-4">
      <InstalledPane />
    </div>
  );
}
