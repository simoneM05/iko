import { useState } from "react";
import { useTranslation } from "react-i18next";
import { supportsOmpFastMode, type OmpServiceTier } from "@thock/ipc/omp-service-tier";
import { Dropdown, DropdownTrigger } from "@thock/ui/components/base/dropdown/dropdown";
import { GlassDivider, GlassPopover } from "@thock/ui/components/base/dropdown/glass-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@thock/ui/components/base/tooltip/tooltip";
import { cx } from "@thock/ui/utils/cx";
import { EFFORT_LABEL_KEYS, effortIndex, effortLevels, type EffortLevel } from "./effort-levels";
import { EffortSlider } from "./effort-slider";
import { OmpSpeedSection } from "./omp-speed-section";
import { TRAY_BUTTON } from "./tray-styles";

/**
 * The effort of the model in use, beside the model button: little bars filled
 * up to the level, and a ruler to change it. The faster service tier lives in
 * the same panel, for the models that have one. Nothing to choose, no button.
 */
export function EffortMenu({ engine, model, value, onChange, serviceTier, onServiceTierChange }: {
  engine: string;
  model: string;
  value: EffortLevel;
  onChange: (level: EffortLevel) => void;
  /** Speed tier of the engine in use (Codex, and Codex models through OMP). */
  serviceTier: OmpServiceTier;
  onServiceTierChange: (tier: OmpServiceTier) => Promise<void>;
}) {
  const { t } = useTranslation();
  const [isOpen, setOpen] = useState(false);
  const levels = effortLevels(engine, model);
  if (levels.length < 2) return null;

  const index = effortIndex(levels, value);
  const name = t(EFFORT_LABEL_KEYS[levels[index]]);
  const hasFast = engine === "codex" || (engine === "omp" && supportsOmpFastMode(model));
  const label = `${t("chat.effort")}: ${name}${hasFast && serviceTier === "priority" ? " · Fast" : ""}`;

  return (
    <Dropdown isOpen={isOpen} onOpenChange={setOpen}>
      <Tooltip>
        <TooltipTrigger>
          <DropdownTrigger
            data-effort-trigger
            aria-label={label}
            className={cx(TRAY_BUTTON, "-ml-1 h-[30px] w-[30px] shrink-0 justify-center px-0 text-foreground")}
          >
            <span aria-hidden className="flex h-3.5 items-end gap-[1.5px]">
              {levels.map((level, i) => (
                <span
                  key={level}
                  style={{ height: 4 + (i * 10) / (levels.length - 1) }}
                  className={cx("block w-0.5 rounded-[1px] bg-current", i > index && "opacity-30")}
                />
              ))}
            </span>
          </DropdownTrigger>
        </TooltipTrigger>
        {!isOpen && <TooltipContent>{label}</TooltipContent>}
      </Tooltip>

      <GlassPopover aria-label={t("chat.effort")} over="trigger" width={264}>
        <div className="px-2.5 pt-[7px] pb-[3px] text-[13.5px] leading-5">
          <div className="flex justify-between gap-3">
            <span className="text-muted-foreground">{t("chat.effort")}</span>
            <span className="inline-block font-medium first-letter:uppercase">{name}</span>
          </div>
          <div className="mt-0.5">
            <EffortSlider levels={levels} value={value} onChange={onChange} />
          </div>
        </div>
        {hasFast && (
          <>
            <GlassDivider />
            <OmpSpeedSection
              model={model}
              supported={engine === "codex" || undefined}
              value={serviceTier}
              onChange={onServiceTierChange}
            />
          </>
        )}
      </GlassPopover>
    </Dropdown>
  );
}
