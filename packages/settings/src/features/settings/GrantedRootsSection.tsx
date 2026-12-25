import { ToolButton } from "@thock/ui/components/base/buttons/tool-button";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import Trash2 from "lucide-react/dist/esm/icons/trash-2";
import {
  SettingsCard,
  SettingsRow,
  SettingsSectionLabel,
} from "@thock/ui/components/application/settings/settings-rows";
import { ConfirmDialog } from "@thock/ui/components/dialogs";
import { ipc } from "@thock/ipc";
import { errorText } from "@thock/ipc/errors";

/**
 * Settings › Projects › Granted folders: the folders outside the projects the
 * user allowed on request (lib/grant.ts flow). Desktop only: the web bridge
 * never routes these commands, so the tab is not registered there.
 */
export function GrantedRootsSection() {
  const { t } = useTranslation();
  const [grantedRoots, setGrantedRoots] = useState<string[] | null>(null);
  const [revoking, setRevoking] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    ipc
      .listGrantedRoots()
      .then((roots) => {
        if (!cancelled) setGrantedRoots(roots ?? []);
      })
      .catch((e) => {
        if (!cancelled) setError(errorText(e));
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="flex w-full flex-col gap-2">
      {error && (
        <p role="alert" className="text-ui text-error">
          {t("common.error")}: {error}
        </p>
      )}
      <SettingsSectionLabel anchor="grantedRoots">
        {t("settings.grantedRoots")}
        <span className="ml-2 text-small font-normal text-fg-3">{t("settings.grantedRootsDesc")}</span>
      </SettingsSectionLabel>
      {grantedRoots?.length === 0 && (
        <p className="px-1 py-2 text-ui text-fg-3">{t("settings.grantedRootsEmpty")}</p>
      )}
      {grantedRoots && grantedRoots.length > 0 && (
        <SettingsCard>
          {grantedRoots.map((dir) => (
            <SettingsRow key={dir} label={dir}>
              <ToolButton
                aria-label={t("settings.revokeAccess")}
                title={t("settings.revokeAccess")}
                onClick={() => setRevoking(dir)}
                className="hover:text-text-error-primary"
              >
                <Trash2 className="size-4" aria-hidden />
              </ToolButton>
            </SettingsRow>
          ))}
        </SettingsCard>
      )}

      {revoking && (
        <ConfirmDialog
          danger
          message={t("settings.revokeAccessConfirm", { dir: revoking })}
          onCancel={() => setRevoking(null)}
          onConfirm={() => {
            const dir = revoking;
            setRevoking(null);
            setError(null);
            void ipc
              .revokeGrantedRoot(dir)
              .then(() => setGrantedRoots((roots) => roots?.filter((r) => r !== dir) ?? roots))
              .catch((e) => setError(errorText(e)));
          }}
        />
      )}
    </div>
  );
}
