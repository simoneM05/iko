/**
 * Notice for pages whose management actions are desktop-only: the web bridge
 * deliberately does not dispatch their commands, so a remote browser must not
 * render controls that cannot work. Shared by Skills and MCP.
 */
import { useTranslation } from "react-i18next";
import MonitorDown from "lucide-react/dist/esm/icons/monitor-down";

export function LocalOnlyNotice({ message }: { message: string }) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col gap-1 rounded-xl border border-line bg-sheet px-4 py-3">
      <p className="flex items-center gap-2 text-ui font-medium text-fg-1">
        <MonitorDown className="size-4 shrink-0 text-fg-2" aria-hidden />
        {t("settings.localOnlyTitle")}
      </p>
      <p className="text-small text-fg-2">{message}</p>
    </div>
  );
}
