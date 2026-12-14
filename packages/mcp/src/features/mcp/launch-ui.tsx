/**
 * The two toggles of an entry:
 *
 * - Enabled: writes the CLI's own config and affects every client; read-only sources also keep the toggle, showing the real
 *   state but greyed out and not clickable, with the reason in the hover tooltip.
 * - Launch mode: only writes thock settings and only affects engine processes this app starts. With on-demand launch the tool
 *   list still reaches the model (from cache) and the real server starts on the first call.
 *
 * In list rows both are icon-only buttons, with state in aria-pressed and the hover tooltip; the detail dialog
 * keeps the toggles with explanations. Disabled entries and non-stdio entries can't pick on-demand launch: the icon is greyed out but still
 * hoverable / focusable to read the reason; when the whole engine lacks support it takes no space. An entry already on demand can always go back to
 * launching with the session (same rule as the detail toggle and the backend `write_mode`).
 */
import { useTranslation } from "react-i18next";
import Hourglass from "lucide-react/dist/esm/icons/hourglass";
import Power from "lucide-react/dist/esm/icons/power";
import PowerOff from "lucide-react/dist/esm/icons/power-off";
import Zap from "lucide-react/dist/esm/icons/zap";
import { Switch } from "@thock/ui/components/base/switch/switch";
import { cx } from "@thock/ui/utils/cx";
import { readonlyReasonText, type Translate } from "./labels";
import { ROW_ICON_BUTTON } from "./probe-ui";
import type { McpConfigEntry, McpLaunchMode } from "./types";

export function isOnDemand(entry: McpConfigEntry): boolean {
  return entry.launchMode === "onDemand";
}

/** null = can be toggled; otherwise the text explaining why it is unavailable. */
export function launchModeBlockedReason(t: Translate, entry: McpConfigEntry): string | null {
  if (entry.launchModeUnsupported) {
    return t(`mcp.launch.unsupported.${entry.launchModeUnsupported}`, {
      defaultValue: t("mcp.launch.unsupported.engine"),
    });
  }
  if (!entry.enabled) return t("mcp.launch.disabledEntry");
  return null;
}

/** Inline enable toggle: always shows the real enabled state; read-only sources are greyed out and not clickable, with the reason on hover. */
export function EnableToggle({
  entry,
  pending,
  onChange,
}: {
  entry: McpConfigEntry;
  pending: boolean;
  onChange: (enabled: boolean) => void;
}) {
  const { t } = useTranslation();
  const readonlyReason = entry.writable ? null : readonlyReasonText(t, entry);
  const Icon = entry.enabled ? Power : PowerOff;
  return (
    <button
      type="button"
      aria-label={t("mcp.toggle", { name: entry.name })}
      aria-pressed={entry.enabled}
      // aria-disabled rather than disabled: a disabled button gets no hover, so the reason tooltip would never show.
      aria-disabled={readonlyReason !== null || undefined}
      title={
        readonlyReason ??
        t(entry.enabled ? "mcp.enableHint.on" : "mcp.enableHint.off", { name: entry.name })
      }
      disabled={pending}
      onClick={readonlyReason !== null ? undefined : () => onChange(!entry.enabled)}
      className={cx(
        ROW_ICON_BUTTON,
        entry.enabled ? "text-text-primary" : "text-text-tertiary",
        readonlyReason !== null && "cursor-not-allowed opacity-40 hover:bg-transparent",
      )}
    >
      <Icon className="size-3.5" aria-hidden />
    </button>
  );
}

/** Inline launch-mode toggle: lightning = launch with the session, hourglass = launch on demand. */
export function LaunchModeToggle({
  entry,
  pending,
  onChange,
}: {
  entry: McpConfigEntry;
  pending: boolean;
  onChange: (mode: McpLaunchMode) => void;
}) {
  const { t } = useTranslation();
  const onDemand = isOnDemand(entry);
  // When the whole engine lacks support every row is the same: take no space, the reason is in the details.
  if (entry.launchModeUnsupported === "engine" && !onDemand) return null;
  const blocked = launchModeBlockedReason(t, entry);
  // Only block "switch to on demand"; switching back to with-the-session is always allowed.
  const locked = blocked !== null && !onDemand;
  const Icon = onDemand ? Hourglass : Zap;
  return (
    <button
      type="button"
      aria-label={t("mcp.launch.toggle", { name: entry.name })}
      aria-pressed={onDemand}
      // aria-disabled rather than disabled: a disabled button gets no hover, so the reason tooltip would never show.
      aria-disabled={locked || undefined}
      title={
        locked
          ? blocked
          : t(onDemand ? "mcp.launch.onDemandHint" : "mcp.launch.eagerHint", { name: entry.name })
      }
      disabled={pending}
      onClick={locked ? undefined : () => onChange(onDemand ? "eager" : "onDemand")}
      className={cx(
        ROW_ICON_BUTTON,
        onDemand ? "bg-background-tertiary-default text-text-primary" : "text-text-tertiary",
        locked && "cursor-not-allowed opacity-40 hover:bg-transparent",
      )}
    >
      <Icon className="size-3.5" aria-hidden />
    </button>
  );
}

/** Full row in the detail dialog: toggle + explanation. */
export function LaunchModeRow({
  entry,
  pending,
  onChange,
}: {
  entry: McpConfigEntry;
  pending: boolean;
  onChange: (mode: McpLaunchMode) => void;
}) {
  const { t } = useTranslation();
  const blocked = launchModeBlockedReason(t, entry);
  return (
    <div className="flex flex-col gap-1 rounded-2lg border border-separator-border px-3 py-2">
      <div className="flex items-center justify-between gap-3">
        <span className="text-body-2-regular text-text-primary">{t("mcp.launch.title")}</span>
        <Switch
          size="sm"
          aria-label={t("mcp.launch.toggle", { name: entry.name })}
          isSelected={isOnDemand(entry)}
          isDisabled={pending || (blocked !== null && !isOnDemand(entry))}
          onChange={(onDemand) => onChange(onDemand ? "onDemand" : "eager")}
        />
      </div>
      <p className="text-caption-1-regular text-text-secondary">
        {blocked ?? t("mcp.launch.description")}
      </p>
    </div>
  );
}
