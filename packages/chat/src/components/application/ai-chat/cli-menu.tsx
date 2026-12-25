import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { OmpServiceTier } from "@thock/ipc/omp-service-tier";
import { Dropdown, DropdownTrigger } from "@thock/ui/components/base/dropdown/dropdown";
import { GlassPopover } from "@thock/ui/components/base/dropdown/glass-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@thock/ui/components/base/tooltip/tooltip";
import { CLI_DISPLAY_NAMES } from "@thock/ui/components/foundations/icons/engine-brands";
import { EngineIcon } from "@thock/ui/components/foundations/icons/engine-icon";
import { useUiPrefs } from "@thock/ui/kit/ui-prefs";
import { cx } from "@thock/ui/utils/cx";
import { DEFAULT_EFFORT, type EffortLevel } from "./effort-levels";
import { EffortMenu } from "./effort-menu";
import { ModelPanel, type ChannelOption } from "./engine-model-panel";
import { TRAY_BUTTON } from "./tray-styles";

export type { EffortLevel } from "./effort-levels";

export interface MenuOption {
  id: string;
  label: string;
  /** Engine is installed and spawnable. */
  available?: boolean;
  disabled?: boolean;
  disabledReason?: string;
}

export interface ModelOption {
  /** "" selects the CLI/provider default model. */
  id: string;
  label: string;
  /** Catalog provider ("kimi-code"); derived from the "provider/model" id
   *  when the catalog entry is missing. Two or more distinct providers turn
   *  the engine's list into labeled sections. */
  provider?: string;
}

/** Engine mark and model name, or one of the two (Settings › General ›
 *  Interface); the tooltip and the accessible name carry the rest. An engine
 *  without a model shows its own name. min-w-0 lets it shrink instead of
 *  pushing the send button out of the composer. */
function ModelTrigger({ engine, engineName, model, modelId, isOpen }: {
  engine: string;
  engineName: string;
  /** Selected model of the engine in use, when it has a model list. */
  model: ModelOption | undefined;
  modelId: string;
  isOpen: boolean;
}) {
  const { modelLabel } = useUiPrefs();
  const label = `${engineName}${model ? ` / ${model.label}` : ""}`;
  return (
    <Tooltip>
      <TooltipTrigger>
        <DropdownTrigger
          data-model-trigger
          aria-label={label}
          className={cx(TRAY_BUTTON, "h-[30px] gap-[7px] px-2 text-[13px] text-foreground")}
        >
          {modelLabel !== "name" && <EngineIcon engine={engine} size={15} className="shrink-0" />}
          {modelLabel !== "icon" && (
            <span className="max-w-56 min-w-0 truncate font-medium @max-md/composer:max-w-36">
              {model?.label ?? engineName}
            </span>
          )}
        </DropdownTrigger>
      </TooltipTrigger>
      {!isOpen && (
        <TooltipContent className="[overflow-wrap:anywhere]">
          <div>{label}</div>
          {modelId && modelId !== model?.label && <div>{modelId}</div>}
        </TooltipContent>
      )}
    </Tooltip>
  );
}

/**
 * The model of the conversation, beside the send button, and its effort: two
 * buttons, each with its panel right above it.
 */
export function CliMenu({
  options,
  value,
  onChange,
  modelsByEngine,
  models,
  onModelChange,
  efforts,
  onEffortChange,
  channelsByEngine,
  selectedChannels,
  onChannelChange,
  ompServiceTier,
  onOmpServiceTierChange,
  codexServiceTier,
  onCodexServiceTierChange,
  onRefreshModels,
  onOpened,
  loadingEngines,
}: {
  options: MenuOption[];
  value: string;
  onChange: (id: string) => void;
  /** Per-engine model lists; concrete ids only, CLI default first. */
  modelsByEngine: Record<string, ModelOption[]>;
  /** Selected model id per engine. */
  models: Record<string, string>;
  onModelChange: (engine: string, id: string) => void;
  /** Reasoning effort per engine. */
  efforts: Record<string, EffortLevel>;
  onEffortChange: (engine: string, level: EffortLevel) => void;
  channelsByEngine?: Record<string, ChannelOption[]>;
  selectedChannels?: Record<string, string>;
  onChannelChange?: (engine: string, id: string) => void;
  ompServiceTier: OmpServiceTier;
  onOmpServiceTierChange: (tier: OmpServiceTier) => Promise<void>;
  codexServiceTier: OmpServiceTier;
  onCodexServiceTierChange: (tier: OmpServiceTier) => Promise<void>;
  /** Re-probe provider configs and model catalogs (refresh button). */
  onRefreshModels?: () => void | Promise<void>;
  /** The user opened the menu (some catalogs are read only then). */
  onOpened?: () => void;
  /** Engine ids whose catalog probe has not returned yet (loading hint). */
  loadingEngines?: readonly string[];
}) {
  const { t } = useTranslation();
  const [isOpen, setOpen] = useState(false);
  const engineName = CLI_DISPLAY_NAMES[value] ?? options.find((o) => o.id === value)?.label ?? value;
  const selectedModelId = models[value] ?? "";
  const selectedModel = modelsByEngine[value]?.find((m) => m.id === selectedModelId);

  // The engine first: the model, and the effort that comes back with it, then
  // land on the conversation that already runs on that engine.
  const pickModel = (engine: string, id: string) => {
    if (engine === value && id === selectedModelId) return;
    if (engine !== value) onChange(engine);
    onModelChange(engine, id);
  };
  const pickEngine = (engine: string) => {
    if (engine !== value) onChange(engine);
  };
  const pickChannel = (engine: string, id: string) => {
    onChannelChange?.(engine, id);
    pickEngine(engine);
  };

  return (
    <>
      <Dropdown
        isOpen={isOpen}
        onOpenChange={(next) => {
          setOpen(next);
          if (next) onOpened?.();
        }}
      >
        <ModelTrigger
          engine={value}
          engineName={engineName}
          model={selectedModel}
          modelId={selectedModelId}
          isOpen={isOpen}
        />
        <GlassPopover aria-label={t("chat.modelPicker")} over="trigger" width={288}>
          <ModelPanel
            options={options}
            value={value}
            modelsByEngine={modelsByEngine}
            models={models}
            onPickModel={pickModel}
            onPickEngine={pickEngine}
            channelsByEngine={channelsByEngine}
            selectedChannels={selectedChannels}
            onPickChannel={onChannelChange ? pickChannel : undefined}
            onRefresh={onRefreshModels}
            loadingEngines={loadingEngines}
            onClose={() => setOpen(false)}
          />
        </GlassPopover>
      </Dropdown>
      <EffortMenu
        engine={value}
        model={selectedModelId}
        value={efforts[value] ?? DEFAULT_EFFORT}
        onChange={(level) => onEffortChange(value, level)}
        serviceTier={value === "codex" ? codexServiceTier : ompServiceTier}
        onServiceTierChange={value === "codex" ? onCodexServiceTierChange : onOmpServiceTierChange}
      />
    </>
  );
}
