import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { getAppVersion } from "@thock/ipc/platform";
import { Button as KButton } from "@thock/ui/kit/primitives";
import { useAppUpdateStore } from "@thock/workbench/features/update/app-update";

/**
 * The running version, always in sight at the foot of the sidebar; a click
 * opens Settings › About. Reads the version locally once (no network): when
 * the startup check or "Check for updates" found a newer one, an accent dot
 * says so. Nothing here asks the network or starts a download.
 */
export function AppVersionButton({ onOpen }: { onOpen: () => void }) {
  const { t } = useTranslation();
  const [version, setVersion] = useState<string | null>(null);
  const available = useAppUpdateStore((s) =>
    s.status.kind === "available" ? s.status.update.version : null,
  );

  useEffect(() => {
    let cancelled = false;
    void getAppVersion().then((v) => {
      if (!cancelled) setVersion(v);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  if (!version) return null;
  const label = available
    ? t("appUpdate.sidebarUpdate", { version: available })
    : t("appUpdate.sidebarVersion", { version });

  return (
    <KButton
      variant="ghost"
      size="sm"
      onClick={onOpen}
      aria-label={label}
      title={label}
      data-testid="sidebar-app-version"
      className="min-w-0 text-fg-3 tabular-nums"
    >
      {available && <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-accent-solid" />}
      <span className="truncate">v{version}</span>
    </KButton>
  );
}
