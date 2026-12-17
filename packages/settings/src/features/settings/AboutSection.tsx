import { PlainButton } from "@thock/ui/components/base/buttons/plain-button";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  SettingsCard,
  SettingsRow,
  SettingsSectionLabel,
} from "@thock/ui/components/application/settings/settings-rows";
import { getAppVersion, isWeb, openExternal } from "@thock/ipc/platform";
import { GITHUB_REPO_URL } from "@thock/ipc/version/changelog";
import { AppUpdateRows } from "./AppUpdateRows";

function ExternalLink({ url, children }: { url: string; children: string }) {
  return (
    <PlainButton
      onClick={() => openExternal(url)}
      className="cursor-pointer truncate text-body-2-regular text-text-secondary underline-offset-2 hover:text-text-primary hover:underline"
    >
      {children}
    </PlainButton>
  );
}

/** About page: app name, version, repository and license (third-party
 *  copyright notices live in LICENSE and THIRD_PARTY_NOTICES.md), and the
 *  app's own updates (desktop only, #121). */
export function AboutSection() {
  const { t } = useTranslation();
  const [version, setVersion] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void getAppVersion().then((v) => {
      if (!cancelled) setVersion(v);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="flex w-full flex-col gap-2">
      <SettingsSectionLabel>Thock</SettingsSectionLabel>
      <SettingsCard>
        <SettingsRow label={t("settings.aboutVersion")}>
          <span className="text-body-2-regular text-text-secondary">{version ?? "—"}</span>
        </SettingsRow>
        <SettingsRow label={t("settings.aboutRepository")}>
          <ExternalLink url={GITHUB_REPO_URL}>github.com/simoneM05/thock</ExternalLink>
        </SettingsRow>
        <SettingsRow label={t("settings.aboutLicense")}>
          <span className="text-body-2-regular text-text-secondary">MIT</span>
        </SettingsRow>
      </SettingsCard>
      {!isWeb && (
        <>
          <SettingsSectionLabel>{t("appUpdate.section")}</SettingsSectionLabel>
          <SettingsCard>
            <AppUpdateRows />
          </SettingsCard>
        </>
      )}
    </div>
  );
}
