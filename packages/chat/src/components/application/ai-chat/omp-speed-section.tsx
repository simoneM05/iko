import { useState } from "react";
import { useTranslation } from "react-i18next";
import Zap from "lucide-react/dist/esm/icons/zap";
import RotateCcw from "lucide-react/dist/esm/icons/rotate-ccw";
import { supportsOmpFastMode, type OmpServiceTier } from "@thock/ipc/omp-service-tier";
import { ToolButton } from "@thock/ui/components/base/buttons/tool-button";
import { GlassRow } from "@thock/ui/components/base/dropdown/glass-menu";

/** The faster service tier: on, off, or back to what the CLI is set to. */
export function OmpSpeedSection({ model, value, onChange, supported: supportedProp }: {
  model: string;
  value: OmpServiceTier;
  onChange: (tier: OmpServiceTier) => Promise<void>;
  /** When set, bypasses the openai-codex model gate (Codex engine Fast). */
  supported?: boolean;
}) {
  const { t } = useTranslation();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(false);
  const supported = supportedProp ?? supportsOmpFastMode(model);
  if (!supported) return null;
  const enabled = value === "priority";
  const change = async (tier: OmpServiceTier) => {
    if (saving) return;
    setSaving(true);
    setError(false);
    try { await onChange(tier); }
    catch { setError(true); }
    finally { setSaving(false); }
  };
  return (
    <div>
      <div className="flex items-center gap-1">
        <GlassRow
          aria-pressed={enabled}
          title={value === null ? t("chat.ompSpeedInherit") : t(enabled ? "chat.ompFastDisable" : "chat.ompFastEnable")}
          disabled={saving}
          checked={enabled}
          onClick={() => void change(enabled ? "default" : "priority")}
          className="min-w-0 flex-1"
        >
          <Zap className="size-4 shrink-0" fill={enabled ? "currentColor" : "none"} aria-hidden />
          <span className="min-w-0 flex-1 truncate">{t("chat.ompFastToggle")}</span>
        </GlassRow>
        {/* Nothing to reset while it already follows the CLI. */}
        {value !== null && (
          <ToolButton
            aria-label={t("chat.ompSpeedReset")}
            title={t("chat.ompSpeedReset")}
            disabled={saving}
            onClick={() => void change(null)}
          >
            <RotateCcw className="size-3.5" aria-hidden />
          </ToolButton>
        )}
      </div>
      {error && <p role="alert" className="px-3 py-1 text-[12.5px] leading-[18px]">{t("chat.ompSpeedSaveError")}</p>}
    </div>
  );
}
