import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { SettingsCard, SettingsSectionLabel } from "@thock/ui/components/application/settings/settings-rows";
import { CodexSignIn } from "@thock/chat/features/chat/components/CodexSignIn";
import { useCodexSignIn } from "@thock/chat/features/chat/codex-sign-in";

/** Codex says who is signed in and does the sign-in: its files are not read.
 *  An API key is a channel, in the list right below. */
export function CodexAuthSection({ onSignedIn }: { onSignedIn: () => void }) {
  const { t } = useTranslation();
  const isDone = useCodexSignIn((s) => s.phase.name === "done");
  useEffect(() => {
    if (isDone) onSignedIn();
  }, [isDone, onSignedIn]);
  return (
    <div className="flex w-full flex-col gap-2">
      <SettingsSectionLabel anchor="codexAuth">{t("shell.auth.codex.title")}</SettingsSectionLabel>
      <SettingsCard>
        <div className="px-4 py-3.5 text-ui"><CodexSignIn /></div>
      </SettingsCard>
    </div>
  );
}
