import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  SettingsCard,
  SettingsRow,
  SettingsSectionLabel,
} from "@thock/ui/components/application/settings/settings-rows";
import { getAppVersion, openExternal } from "@thock/ipc/platform";
import { GITHUB_REPO_URL } from "@thock/ipc/version/changelog";

const UPSTREAM_URL = "https://github.com/zhukunpenglinyutong/desktop-cc-gui";

function ExternalLink({ url, children }: { url: string; children: string }) {
  return (
    <button
      type="button"
      onClick={() => openExternal(url)}
      className="cursor-pointer truncate text-body-2-regular text-text-secondary underline-offset-2 hover:text-text-primary hover:underline"
    >
      {children}
    </button>
  );
}

/** About page: app name, version, repository, license and upstream credits. */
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
      <p className="px-3 text-body-2-regular text-text-secondary">
        <ExternalLink url={UPSTREAM_URL}>
          Based on desktop-cc-gui by zhukunpenglinyutong
        </ExternalLink>
      </p>
    </div>
  );
}
