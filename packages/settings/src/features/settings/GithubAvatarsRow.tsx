import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import CircleUserRound from "lucide-react/dist/esm/icons/circle-user-round";
import { Switch } from "@thock/ui/components/base/switch/switch";
import { SettingsRow } from "@thock/ui/components/application/settings/settings-rows";
import { errorText } from "@thock/ipc/errors";
import {
  hydrateGithubAvatarPreference,
  useGithubAvatarPreferenceStore,
} from "@thock/chat/features/chat/github-avatar-preference";

/** Settings › General › App: GitHub avatars for sidebar projects and
 *  tracker people (#69). On by default; switched off, the app does not contact
 *  GitHub for them and rows keep the folder icon / initial. */
export function GithubAvatarsRow() {
  const { t } = useTranslation();
  const enabled = useGithubAvatarPreferenceStore((s) => s.enabled);
  const [error, setError] = useState<string | null>(null);

  // Authoritative read on mount: startup hydration may have failed and left
  // the switch at its default. Reading settings is local, no network.
  useEffect(() => {
    void hydrateGithubAvatarPreference();
  }, []);

  const onChange = (on: boolean) => {
    void useGithubAvatarPreferenceStore
      .getState()
      .setEnabled(on)
      .then(() => setError(null))
      .catch((e) => setError(errorText(e)));
  };

  return (
    <SettingsRow
      anchor="githubAvatars"
      icon={CircleUserRound}
      label={t("settings.githubAvatars")}
      description={t("settings.githubAvatarsDesc")}
    >
      <div className="flex shrink-0 items-center gap-2">
        {error && (
          <span
            role="alert"
            className="max-w-48 truncate text-caption-1-regular text-text-error-primary"
            title={error}
          >
            {t("common.error")}: {error}
          </span>
        )}
        <Switch
          size="sm"
          aria-label={t("settings.githubAvatars")}
          isSelected={enabled}
          onChange={onChange}
        />
      </div>
    </SettingsRow>
  );
}
