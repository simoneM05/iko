import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import ChevronLeft from "lucide-react/dist/esm/icons/chevron-left";
import { supportsOmpFastMode, type OmpServiceTier } from "@thock/ipc/omp-service-tier";
import { Dropdown, DropdownTrigger } from "@thock/ui/components/base/dropdown/dropdown";
import {
  GlassDivider,
  GlassPopover,
  GlassRow,
  GlassSide,
} from "@thock/ui/components/base/dropdown/glass-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@thock/ui/components/base/tooltip/tooltip";
import { ModalShell } from "@thock/ui/components/dialogs";
import { CLI_DISPLAY_NAMES, inferModelEngine } from "@thock/ui/components/foundations/icons/engine-brands";
import { EngineIcon } from "@thock/ui/components/foundations/icons/engine-icon";
import { MOBILE_MEDIA, useMediaQuery } from "@thock/ui/hooks/use-media-query";
import { cx } from "@thock/ui/utils/cx";
import { EFFORT_LEVELS, EFFORT_LABEL_KEYS, supportsEffort, type EffortLevel } from "./effort-levels";
import { EngineFlyout, EngineModelPanel, type ChannelOption } from "./engine-model-panel";
import {
  readRecentModels,
  rememberModel,
  shortModelList,
  storeRecentModels,
  type ModelPick,
  type ShortListRow,
} from "./recent-models";
import { TRAY_BUTTON } from "./tray-styles";

export type { EffortLevel } from "./effort-levels";

/**
 * The model of the conversation, beside the send button: engine icon and model
 * name. The menu is the short list of the models in use, with the effort in a
 * side panel; "All models" turns it into the engine list, whose rows fly out
 * the whole catalog (search, channels, effort, speed).
 */

export interface MenuOption {
  id: string;
  label: string;
  /** Engine is installed and spawnable — drives the status dot. */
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
   *  the flyout list into labeled sections. */
  provider?: string;
}

/** Hover-intent delay before a row hover opens its model flyout. */
const HOVER_INTENT_MS = 200;

/* -------------------------------------------------------------- engine row */

/** One engine of "All models": brand mark, name (heavier for the engine in
 *  use) and the arrow of its flyout. */
function EngineRow({
  option,
  selected,
  flyoutOpen,
  onSelect,
  onHover,
  onHoverEnd,
  onFocusEngine,
}: {
  option: MenuOption;
  selected: boolean;
  /** This engine's flyout is currently open. */
  flyoutOpen: boolean;
  /** Row click: show this engine's model list (the engine itself switches
   *  when a model is picked there). */
  onSelect: () => void;
  /** Pointer enters the row: schedule this engine's flyout after the
   *  hover-intent delay (desktop only; mobile passes nothing). */
  onHover?: () => void;
  /** Pointer leaves the row: cancel a pending hover-open. */
  onHoverEnd?: () => void;
  /** Keyboard focus lands on the row: open the flyout immediately — Tab
   *  is deliberate, no intent delay needed. */
  onFocusEngine?: () => void;
}) {
  return (
    <GlassRow
      active={flyoutOpen}
      opens
      aria-disabled={option.disabled || undefined}
      title={option.disabled ? option.disabledReason : undefined}
      aria-pressed={selected}
      onClick={onSelect}
      onMouseEnter={onHover}
      onMouseLeave={onHoverEnd}
      onFocus={onFocusEngine}
    >
      <EngineIcon engine={option.id} size={16} className="shrink-0" />
      <span className={cx("min-w-0 flex-1 truncate", selected && "font-medium")}>
        {CLI_DISPLAY_NAMES[option.id] ?? option.label}
      </span>
    </GlassRow>
  );
}

/** Engine icon and model name, nothing else; the tooltip and the accessible
 *  name carry the rest (engine, effort, Fast, model id). An engine without a
 *  model list shows its own name. min-w-0 lets it shrink instead of pushing
 *  the send button out of the composer. */
function CliMenuTrigger({
  engine,
  engineName,
  model,
  effort,
  ompServiceTier,
  codexServiceTier,
  modelId,
  isOpen,
}: {
  engine: string;
  /** Display name of the active engine. */
  engineName: string;
  /** Selected model of the active engine, when it has a model list. */
  model: ModelOption | undefined;
  effort: EffortLevel;
  ompServiceTier: OmpServiceTier;
  codexServiceTier: OmpServiceTier;
  modelId: string;
  isOpen: boolean;
}) {
  const { t } = useTranslation();
  const isFast =
    (engine === "omp" && supportsOmpFastMode(modelId) && ompServiceTier === "priority") ||
    (engine === "codex" && codexServiceTier === "priority");
  const selectionLabel = [
    `${engineName}${model ? ` / ${model.label}` : ""}`,
    ...(supportsEffort(engine) ? [t(EFFORT_LABEL_KEYS[effort])] : []),
    ...(isFast ? ["Fast"] : []),
  ].join(" · ");
  return (
    <Tooltip>
      <TooltipTrigger>
        <DropdownTrigger
          aria-label={selectionLabel}
          className={cx(TRAY_BUTTON, "h-[30px] gap-[7px] px-2 text-[13px] text-foreground")}
        >
          <EngineIcon engine={rowEngine(engine, model)} size={15} className="shrink-0" />
          <span className="max-w-56 min-w-0 truncate font-medium @max-md/composer:max-w-36">
            {model?.label ?? engineName}
          </span>
        </DropdownTrigger>
      </TooltipTrigger>
      {!isOpen && <TooltipContent className="[overflow-wrap:anywhere]">
        <div>{selectionLabel}</div>
        {modelId && modelId !== model?.label && <div>{modelId}</div>}
      </TooltipContent>}
    </Tooltip>
  );
}

/** Whose mark stands for a model: its maker when the name tells (an engine can
 *  serve several), else the engine. */
function rowEngine(engine: string, model: { id: string; label: string } | undefined): string {
  if (!model) return engine;
  return inferModelEngine(model.label) ?? inferModelEngine(model.id) ?? engine;
}

/** The first view: the models in use, the effort, the way to all the others. */
function ShortList({
  rows,
  value,
  selectedModelId,
  effort,
  effortOpen,
  onPick,
  onLeaveEffort,
  onOpenEffort,
  onOpenAll,
}: {
  rows: ShortListRow[];
  value: string;
  selectedModelId: string;
  /** Null when the engine in use has no effort levels. */
  effort: EffortLevel | null;
  effortOpen: boolean;
  onPick: (pick: ModelPick) => void;
  onLeaveEffort: () => void;
  onOpenEffort: () => void;
  onOpenAll: () => void;
}) {
  const { t } = useTranslation();
  return (
    <>
      <div role="radiogroup" aria-label={t("chat.modelPicker")} className="flex flex-col">
        {rows.map((row) => {
          const checked = row.engine === value && row.id === selectedModelId;
          return (
            <GlassRow
              key={`${row.engine}/${row.id}`}
              role="radio"
              checked={checked}
              aria-checked={checked}
              title={`${CLI_DISPLAY_NAMES[row.engine] ?? row.engine} / ${row.label}`}
              onMouseEnter={onLeaveEffort}
              onFocus={onLeaveEffort}
              onClick={() => onPick(row)}
            >
              <EngineIcon engine={rowEngine(row.engine, row)} size={16} className="shrink-0" />
              <span className="min-w-0 flex-1 truncate">{row.label}</span>
            </GlassRow>
          );
        })}
      </div>
      <GlassDivider />
      {effort && (
        <GlassRow
          data-effort-row
          opens
          active={effortOpen}
          aria-expanded={effortOpen}
          onMouseEnter={onOpenEffort}
          onFocus={onOpenEffort}
          onClick={onOpenEffort}
        >
          <span className="min-w-0 flex-1 truncate">{t("chat.effort")}</span>
          <span className="shrink-0 text-muted-foreground">{t(EFFORT_LABEL_KEYS[effort])}</span>
        </GlassRow>
      )}
      <GlassRow data-all-models opens onMouseEnter={onLeaveEffort} onFocus={onLeaveEffort} onClick={onOpenAll}>
        <span className="min-w-0 flex-1 truncate">{t("chat.allModels")}</span>
      </GlassRow>
    </>
  );
}

/** The second view: every engine; the pointed one flies out its catalog. Row
 *  hover opens it after the parent's hover-intent delay, keyboard focus
 *  immediately. */
function EngineList({
  options,
  value,
  openEngine,
  isMobile,
  onBack,
  onSelectEngine,
  onHoverEngine,
  onHoverEngineEnd,
  onFocusEngine,
}: {
  options: MenuOption[];
  value: string;
  /** Engine whose model flyout is open, null when closed. */
  openEngine: string | null;
  isMobile: boolean;
  onBack: () => void;
  onSelectEngine: (option: MenuOption) => void;
  /** Row hover: pre-open this engine's model flyout. */
  onHoverEngine: (option: MenuOption) => void;
  /** Row hover end: cancel a pending hover-open. */
  onHoverEngineEnd: () => void;
  /** Row keyboard focus: open this engine's flyout immediately. */
  onFocusEngine: (option: MenuOption) => void;
}) {
  const { t } = useTranslation();
  return (
    <>
      <GlassRow data-models-back onClick={onBack} className="text-muted-foreground">
        <ChevronLeft aria-hidden className="size-4 shrink-0" />
        <span className="min-w-0 flex-1 truncate">{t("chat.backToRecentModels")}</span>
      </GlassRow>
      <GlassDivider />
      {options.map((option) => (
        // Not `disabled`: that attribute would swallow the click that
        // switches the panel.
        <EngineRow
          key={option.id}
          option={option}
          selected={option.id === value}
          flyoutOpen={option.id === openEngine}
          onSelect={() => onSelectEngine(option)}
          onHover={isMobile ? undefined : () => onHoverEngine(option)}
          onHoverEnd={isMobile ? undefined : onHoverEngineEnd}
          onFocusEngine={isMobile ? undefined : () => onFocusEngine(option)}
        />
      ))}
    </>
  );
}

/** Mobile second-level model dialog: touch has no hover flyout, so tapping
 *  an engine row opens the same EngineModelPanel in a modal instead. */
function EngineModelDialog({
  option,
  modelsByEngine,
  models,
  efforts,
  query,
  onQueryChange,
  onPickModel,
  onEffortChange,
  channelsByEngine,
  selectedChannels,
  onPickChannel,
  ompServiceTier,
  onOmpServiceTierChange,
  codexServiceTier,
  onCodexServiceTierChange,
  onRefreshModels,
  onClose,
}: {
  /** Engine being configured; undefined when the dialog is closed. */
  option: MenuOption | undefined;
  modelsByEngine: Record<string, ModelOption[]>;
  models: Record<string, string>;
  efforts: Record<string, EffortLevel>;
  query: string;
  onQueryChange: (value: string) => void;
  onPickModel: (engine: string, id: string) => void;
  onEffortChange: (engine: string, level: EffortLevel) => void;
  channelsByEngine?: Record<string, ChannelOption[]>;
  selectedChannels?: Record<string, string>;
  onPickChannel?: (engine: string, id: string) => void;
  ompServiceTier: OmpServiceTier;
  onOmpServiceTierChange: (tier: OmpServiceTier) => Promise<void>;
  codexServiceTier: OmpServiceTier;
  onCodexServiceTierChange: (tier: OmpServiceTier) => Promise<void>;
  onRefreshModels?: () => void | Promise<void>;
  onClose: () => void;
}) {
  if (!option) return null;
  return (
    <ModalShell
      onClose={onClose}
      className="max-w-[calc(100vw-32px)]"
    >
      <EngineModelPanel
        option={option}
        models={modelsByEngine[option.id] ?? []}
        selectedModelId={models[option.id] ?? ""}
        query={query}
        onQueryChange={onQueryChange}
        effort={efforts[option.id] ?? "medium"}
        onPickModel={onPickModel}
        onEffortChange={onEffortChange}
        channels={option ? channelsByEngine?.[option.id] : undefined}
        selectedChannelId={option ? selectedChannels?.[option.id] : undefined}
        onPickChannel={onPickChannel}
        ompServiceTier={ompServiceTier}
        onOmpServiceTierChange={onOmpServiceTierChange}
        codexServiceTier={codexServiceTier}
        onCodexServiceTierChange={onCodexServiceTierChange}
        onRefresh={onRefreshModels}
        onClose={onClose}
      />
    </ModalShell>
  );
}

/**
 * CLI + model switcher. Picking from the short list closes the menu; picking a
 * model in an engine's flyout switches to that engine (when installed) and
 * keeps the panel open for Fast / effort.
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
  /** Per-engine reasoning effort, rendered under each flyout's model list. */
  efforts: Record<string, EffortLevel>;
  onEffortChange: (engine: string, level: EffortLevel) => void;
  channelsByEngine?: Record<string, ChannelOption[]>;
  selectedChannels?: Record<string, string>;
  onChannelChange?: (engine: string, id: string) => void;
  ompServiceTier: OmpServiceTier;
  onOmpServiceTierChange: (tier: OmpServiceTier) => Promise<void>;
  codexServiceTier: OmpServiceTier;
  onCodexServiceTierChange: (tier: OmpServiceTier) => Promise<void>;
  /** Re-probe provider configs and model catalogs (flyout refresh button). */
  onRefreshModels?: () => void | Promise<void>;
  /** The user opened the menu (some catalogs are read only then). */
  onOpened?: () => void;
  /** Engine ids whose catalog probe has not returned yet (loading hint). */
  loadingEngines?: readonly string[];
}) {
  const { t } = useTranslation();
  const [isOpen, setOpen] = useState(false);
  const current = options.find((o) => o.id === value);

  const selectedModelId = models[value] ?? "";
  const selectedModel = (modelsByEngine[value] ?? []).find((m) => m.id === selectedModelId);
  const engineName = CLI_DISPLAY_NAMES[value] ?? current?.label ?? value;
  const triggerEffort: EffortLevel = efforts[value] ?? "medium";

  const [recent, setRecent] = useState(readRecentModels);
  const rows = useMemo(
    () => shortModelList({ recent, options, value, models, modelsByEngine }),
    [recent, options, value, models, modelsByEngine],
  );
  const remember = (pick: ModelPick) => {
    const next = rememberModel(rows, pick);
    setRecent(next);
    storeRecentModels(next);
  };

  // Every opening starts from the short list.
  const [view, setView] = useState<"short" | "all">("short");
  const [effortOpen, setEffortOpen] = useState(false);

  // Which engine's model flyout is open, in the "All models" view.
  const [openEngine, setOpenEngine] = useState<string | null>(null);
  // Mobile has no hover, so the flyout never renders there; tapping an
  // engine row opens the same panel as a second-level modal instead.
  const isMobile = useMediaQuery(MOBILE_MEDIA);
  const [dialogEngine, setDialogEngine] = useState<string | null>(null);
  const [query, setQuery] = useState("");

  // The filter belongs to the search, not to one engine: switching the flyout
  // must not wipe what the user typed.
  useEffect(() => {
    setQuery("");
  }, [dialogEngine]);

  const handleOpenChange = (o: boolean) => {
    setOpen(o);
    clearHoverTimer();
    clearEffortTimer();
    setView("short");
    setEffortOpen(false);
    setOpenEngine(null);
    if (o) {
      // Another conversation, in a split, may have added to it.
      setRecent(readRecentModels());
      onOpened?.();
    }
  };
  const showAll = () => {
    clearEffortTimer();
    setEffortOpen(false);
    setView("all");
    // On the engine in use, so the current model is in sight.
    setOpenEngine(isMobile || (modelsByEngine[value] ?? []).length === 0 ? null : value);
  };

  // The way from the effort row to its panel can cross the rows above: they
  // close it only when the pointer stays.
  const effortTimerRef = useRef<number | null>(null);
  const clearEffortTimer = () => {
    if (effortTimerRef.current !== null) window.clearTimeout(effortTimerRef.current);
    effortTimerRef.current = null;
  };
  const leaveEffort = () => {
    clearEffortTimer();
    if (effortOpen) effortTimerRef.current = window.setTimeout(() => setEffortOpen(false), HOVER_INTENT_MS);
  };
  const openEffort = () => {
    clearEffortTimer();
    setEffortOpen(true);
  };
  // Every close path clears the search: outside press and close() skip
  // handleOpenChange above.
  useEffect(() => {
    if (!isOpen) setQuery("");
  }, [isOpen]);

  const dialogOption = options.find((o) => o.id === dialogEngine);
  // Hover pre-opens the row's flyout after a short intent delay: long
  // enough that a pointer crossing rows on its way into the panel's own
  // controls never swaps the panel (the diagonal-path bug that once
  // removed hover), short enough to feel instant when dwelling on a row.
  // Keyboard focus opens immediately — Tab is already deliberate. Either
  // path skips engines without a catalog (nothing to preview) and, at
  // fire time, stays put while the user is typing in the panel's search
  // or channel filter; a click still switches outright.
  const hoverTimerRef = useRef<number | null>(null);
  const clearHoverTimer = () => {
    if (hoverTimerRef.current !== null) {
      window.clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
  };
  useEffect(
    () => () => {
      clearHoverTimer();
      clearEffortTimer();
    },
    [],
  );

  const hoverEngine = (option: MenuOption) => {
    clearHoverTimer();
    if (option.disabled) return;
    if ((modelsByEngine[option.id] ?? []).length === 0) return;
    if (option.id === openEngine) return;
    hoverTimerRef.current = window.setTimeout(() => {
      hoverTimerRef.current = null;
      const active = document.activeElement;
      if (
        active instanceof HTMLElement &&
        active.closest("[data-engine-flyout]") !== null &&
        (active instanceof HTMLInputElement ||
          active instanceof HTMLTextAreaElement ||
          active.isContentEditable)
      ) {
        return;
      }
      setOpenEngine(option.id);
    }, HOVER_INTENT_MS);
  };

  const focusEngine = (option: MenuOption) => {
    clearHoverTimer();
    if (option.disabled) return;
    if ((modelsByEngine[option.id] ?? []).length === 0) return;
    setOpenEngine(option.id);
  };

  // Keep the menu open after a model pick so Fast / effort can be adjusted in
  // the same panel (Codex desktop behavior). A model on another installed
  // engine still switches the active CLI; the flyout stays on that engine.
  const pickModel = (engine: string, id: string) => {
    remember({ engine, id });
    onModelChange(engine, id);
    const target = options.find((o) => o.id === engine);
    if (engine !== value && target && !target.disabled) onChange(engine);
    if (!isMobile) setOpenEngine(engine);
  };

  const pickRecent = ({ engine, id }: ModelPick) => {
    remember({ engine, id });
    if (id !== (models[engine] ?? "")) onModelChange(engine, id);
    if (engine !== value) onChange(engine);
    handleOpenChange(false);
  };

  const pickChannel = (engine: string, id: string) => {
    onChannelChange?.(engine, id);
    const target = options.find((o) => o.id === engine);
    if (engine !== value && target && !target.disabled) onChange(engine);
    if (!isMobile) setOpenEngine(engine);
  };

  const selectEngine = (option: MenuOption) => {
    clearHoverTimer();
    if (option.disabled) return;
    // Mobile: the row tap drills into the second-level model dialog instead
    // of switching engines outright — the engine switches when a model is
    // picked there.
    if (isMobile) {
      setDialogEngine(option.id);
      setOpen(false);
      return;
    }
    // Desktop: the row switches WHICH model list is shown, nothing more. The
    // engine itself changes when a model is picked from that list (see
    // pickModel), so browsing another CLI can never switch the active engine.
    // An engine with no catalog has nothing to browse: keep the old
    // behaviour of switching outright.
    if ((modelsByEngine[option.id] ?? []).length === 0) {
      onChange(option.id);
      setOpen(false);
      return;
    }
    setOpenEngine(option.id);
  };


  const flyoutOption = isMobile ? undefined : options.find((o) => o.id === openEngine);
  const showEffort = effortOpen && view === "short" && supportsEffort(value);
  const side = flyoutOption && view === "all" ? (
    <EngineFlyout
      // Remount per engine: the panel's channel filter is local state
      // and must not leak into the next engine's flyout.
      key={flyoutOption.id}
      option={flyoutOption}
      models={modelsByEngine[flyoutOption.id] ?? []}
      selectedModelId={models[flyoutOption.id] ?? ""}
      query={query}
      onQueryChange={setQuery}
      effort={efforts[flyoutOption.id] ?? "medium"}
      onPickModel={pickModel}
      onEffortChange={onEffortChange}
      channels={channelsByEngine?.[flyoutOption.id]}
      selectedChannelId={selectedChannels?.[flyoutOption.id]}
      onPickChannel={pickChannel}
      ompServiceTier={ompServiceTier}
      onOmpServiceTierChange={onOmpServiceTierChange}
      codexServiceTier={codexServiceTier}
      onCodexServiceTierChange={onCodexServiceTierChange}
      onRefresh={onRefreshModels}
      loading={loadingEngines?.includes(flyoutOption.id)}
    />
  ) : showEffort ? (
    <GlassSide
      prefer="left"
      width={168}
      role="radiogroup"
      aria-label={t("chat.effort")}
      onMouseEnter={clearEffortTimer}
    >
      {EFFORT_LEVELS.map((level) => (
        <GlassRow
          key={level}
          role="radio"
          checked={level === triggerEffort}
          aria-checked={level === triggerEffort}
          onFocus={clearEffortTimer}
          onClick={() => onEffortChange(value, level)}
          className="min-h-[34px]"
        >
          <span className="min-w-0 flex-1 truncate first-letter:uppercase">{t(EFFORT_LABEL_KEYS[level])}</span>
        </GlassRow>
      ))}
    </GlassSide>
  ) : null;

  return (
    <>
    <Dropdown isOpen={isOpen} onOpenChange={handleOpenChange}>
      <CliMenuTrigger
        engine={value}
        engineName={engineName}
        model={selectedModel}
        effort={triggerEffort}
        ompServiceTier={ompServiceTier}
        codexServiceTier={codexServiceTier}
        modelId={selectedModelId}
        isOpen={isOpen}
      />

      <GlassPopover aria-label={t("chat.cliPicker")} side={side}>
        {view === "short" ? (
          <ShortList
            rows={rows}
            value={value}
            selectedModelId={selectedModelId}
            effort={supportsEffort(value) ? triggerEffort : null}
            effortOpen={showEffort}
            onPick={pickRecent}
            onLeaveEffort={leaveEffort}
            onOpenEffort={openEffort}
            onOpenAll={showAll}
          />
        ) : (
          <EngineList
            options={options}
            value={value}
            openEngine={openEngine}
            isMobile={isMobile}
            onBack={() => {
              clearHoverTimer();
              setOpenEngine(null);
              setView("short");
            }}
            onSelectEngine={selectEngine}
            onHoverEngine={hoverEngine}
            onHoverEngineEnd={clearHoverTimer}
            onFocusEngine={focusEngine}
          />
        )}
      </GlassPopover>
    </Dropdown>

    <EngineModelDialog
      option={dialogOption}
      modelsByEngine={modelsByEngine}
      models={models}
      efforts={efforts}
      query={query}
      onQueryChange={setQuery}
      onPickModel={pickModel}
      onEffortChange={onEffortChange}
      channelsByEngine={channelsByEngine}
      selectedChannels={selectedChannels}
      onPickChannel={pickChannel}
      ompServiceTier={ompServiceTier}
      onOmpServiceTierChange={onOmpServiceTierChange}
      codexServiceTier={codexServiceTier}
      onCodexServiceTierChange={onCodexServiceTierChange}
      onRefreshModels={onRefreshModels}
      onClose={() => setDialogEngine(null)}
    />
    </>
  );
}
