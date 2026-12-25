"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { KeyboardEvent, ReactNode } from "react";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import Check from "lucide-react/dist/esm/icons/check";
import ChevronRight from "lucide-react/dist/esm/icons/chevron-right";
import RefreshCw from "lucide-react/dist/esm/icons/refresh-cw";
import Search from "lucide-react/dist/esm/icons/search";
import { ActionFeedbackIcon, useActionFeedback } from "@thock/ui/components/base/action-feedback";
import { ToolButton } from "@thock/ui/components/base/buttons/tool-button";
import { GlassRow } from "@thock/ui/components/base/dropdown/glass-menu";
import { CLI_DISPLAY_NAMES } from "@thock/ui/components/foundations/icons/engine-brands";
import { EngineIcon } from "@thock/ui/components/foundations/icons/engine-icon";
import { cx } from "@thock/ui/utils/cx";
import {
  filterModels,
  groupModelsByProvider,
  isEnterpriseGroup,
  mixesProviders,
  orderModelGroups,
  type ModelGroup,
} from "./model-list";
import type { MenuOption, ModelOption } from "./cli-menu";

export interface ChannelOption {
  id: string;
  label: string;
}

const NO_MODELS: ModelOption[] = [];
const NO_CHANNELS: ChannelOption[] = [];

/** One engine with what is left of it after the search. */
interface EngineGroupView {
  option: MenuOption;
  name: string;
  /** Sections of the models to show; a keyless one has no title. */
  sections: ModelGroup[];
  channels: ChannelOption[];
  /** The search found these channels by name: they stay in sight. */
  channelsFound: boolean;
  /** The whole catalog is empty, whatever the search. */
  bare: boolean;
}

/** What a section header reads: the provider key, except CodeBuddy's
 *  enterprise section, which is titled through i18n. */
function sectionTitle(engineId: string, key: string, t: TFunction): string {
  return isEnterpriseGroup(engineId, key) ? t("chat.modelGroupEnterprise") : key;
}

/** The engines to show for a search. It looks at every catalog: a model by
 *  name, id or provider, a channel by name or id, and an engine by the
 *  beginning of its name, which keeps all its models. */
function searchEngines(
  options: MenuOption[],
  modelsByEngine: Record<string, ModelOption[]>,
  channelsByEngine: Record<string, ChannelOption[]> | undefined,
  needle: string,
  t: TFunction,
): EngineGroupView[] {
  return options.flatMap((option) => {
    const name = CLI_DISPLAY_NAMES[option.id] ?? option.label;
    const all = modelsByEngine[option.id] ?? NO_MODELS;
    const allChannels = channelsByEngine?.[option.id] ?? NO_CHANNELS;
    const whole = !needle || name.toLowerCase().startsWith(needle);
    const models = whole
      ? all
      : filterModels(all, needle, (provider) => sectionTitle(option.id, provider, t));
    const channels = whole
      ? allChannels
      : allChannels.filter((channel) => `${channel.label} ${channel.id}`.toLowerCase().includes(needle));
    if (!whole && models.length === 0 && channels.length === 0) return [];
    // Titles follow the whole catalog: narrowed to one relay, its rows must
    // still say where they come from.
    const sections = mixesProviders(all)
      ? orderModelGroups(groupModelsByProvider(models), option.id)
      : [{ key: "", rows: models }];
    return [{ option, name, sections, channels, channelsFound: !whole, bare: all.length === 0 }];
  });
}

/** Re-reads provider configs and catalogs: spins until they answer. */
function RefreshButton({ onRefresh }: { onRefresh: () => void | Promise<void> }) {
  const { t } = useTranslation();
  const refreshAction = useActionFeedback({ spin: true });
  const refreshing = refreshAction.feedback === "running";
  return (
    <ToolButton
      aria-label={t("common.refresh")}
      title={t("common.refresh")}
      disabled={refreshing}
      onClick={() => {
        if (refreshing) return;
        void refreshAction.start(() => Promise.resolve(onRefresh()));
      }}
    >
      <ActionFeedbackIcon icon={RefreshCw} feedback={refreshAction.feedback} spin iconClassName="size-3.5" />
    </ToolButton>
  );
}

/** Opens and closes in height. The rows exist from the first opening on: a
 *  catalog can hold hundreds of them. */
function Fold({ open, onOpened, children }: { open: boolean; onOpened: () => void; children: ReactNode }) {
  const [seen, setSeen] = useState(open);
  if (open && !seen) setSeen(true);
  return (
    <div
      data-fold={open ? "open" : "closed"}
      onTransitionEnd={(event) => {
        if (open && event.target === event.currentTarget) onOpened();
      }}
      className={cx(
        "grid transition-[grid-template-rows] duration-(--k-dur-slow) ease-(--k-ease) motion-reduce:transition-none",
        open ? "grid-rows-[1fr]" : "grid-rows-[0fr]",
      )}
    >
      {/* Hidden once closed, so Tab skips what is folded away. */}
      <div
        className={cx(
          "min-h-0 overflow-hidden transition-[visibility] duration-(--k-dur-slow) motion-reduce:transition-none",
          open ? "visible" : "invisible",
        )}
      >
        {seen && children}
      </div>
    </div>
  );
}

/** Rows under an engine line up with its name, past the icon. */
const UNDER_ENGINE = "min-h-9 pl-10";
const NOTE = "pr-3 pl-10 text-[12.5px] leading-[18px] text-muted-foreground";

/** The channel an engine goes through: one quiet row with the current one,
 *  which opens the others below it. */
function ChannelRows({ engineId, channels, selectedId, found, locked, onPick }: {
  engineId: string;
  channels: ChannelOption[];
  selectedId: string;
  /** Results of the search: listed without having to open them. */
  found: boolean;
  /** Why nothing here can be picked now; undefined when it can. */
  locked: string | undefined;
  onPick: (engine: string, id: string) => void;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  if (channels.length === 0) return null;
  const selected = channels.find((channel) => channel.id === selectedId);
  const pick = (id: string) => {
    if (locked) return;
    // Before the row under the focus goes away, or the focus leaves the panel.
    ref.current?.querySelector<HTMLElement>("[data-channel-toggle]")?.focus({ preventScroll: true });
    onPick(engineId, id);
    setOpen(false);
  };
  return (
    <div ref={ref}>
      {found ? (
        <div className={cx(NOTE, "pt-1.5 pb-0.5")}>{t("chat.channelPicker")}</div>
      ) : (
        <GlassRow
          data-nav
          data-channel-toggle
          aria-expanded={open}
          title={selected?.label}
          onClick={() => setOpen(!open)}
          className={cx(UNDER_ENGINE, "text-[12.5px]")}
        >
          <span className="shrink-0 text-muted-foreground">{t("chat.channelPicker")}</span>
          <span className="min-w-0 flex-1 truncate text-right">{selected?.label ?? t("chat.channelUnselected")}</span>
          <ChevronRight
            aria-hidden
            className={cx("size-3.5 shrink-0 text-muted-foreground transition-transform duration-(--k-dur-slow)", open && "rotate-90")}
          />
        </GlassRow>
      )}
      {(found || open) && (
        <div role="radiogroup" aria-label={t("chat.channelPicker")}>
          {channels.map((channel) => (
            <GlassRow
              key={channel.id}
              data-nav
              role="radio"
              checked={channel.id === selectedId}
              aria-checked={channel.id === selectedId}
              aria-disabled={locked ? true : undefined}
              title={locked}
              onClick={() => pick(channel.id)}
              className={cx(UNDER_ENGINE, !found && "pl-[52px]")}
            >
              <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{channel.label}</span>
            </GlassRow>
          ))}
        </div>
      )}
    </div>
  );
}

/** An engine: its mark and name, and under them its models and its channel. */
function EngineGroup({
  view,
  current,
  open,
  loading,
  selectedModelId,
  selectedChannelId,
  onToggle,
  onPickModel,
  onPickEngine,
  onPickChannel,
}: {
  view: EngineGroupView;
  /** The engine in use. */
  current: boolean;
  open: boolean;
  /** Its catalog is still being read: the list may be incomplete. */
  loading: boolean;
  /** What this engine is set to. */
  selectedModelId: string;
  selectedChannelId: string;
  onToggle: () => void;
  onPickModel: (engine: string, id: string) => void;
  onPickEngine: (engine: string) => void;
  onPickChannel?: (engine: string, id: string) => void;
}) {
  const { t } = useTranslation();
  const { option, name, sections, channels, channelsFound, bare } = view;
  const ref = useRef<HTMLElement>(null);
  const locked = option.disabled ? (option.disabledReason ?? name) : undefined;
  const withChannels = channels.length > 0 && onPickChannel !== undefined;
  // No catalog to choose from: the engine itself is the choice.
  const pickable = bare && !loading;
  const opens = !pickable || withChannels;
  const shown = open && opens;
  const selectedLabel = sections.flatMap((section) => section.rows).find((model) => model.id === selectedModelId)?.label;

  // Closing the group above moves this one: bring it back in sight.
  const reveal = () => {
    const group = ref.current;
    const list = group?.closest<HTMLElement>("[data-model-list]");
    if (!group || !list) return;
    const top = group.offsetTop;
    const bottom = top + group.offsetHeight;
    if (top < list.scrollTop) list.scrollTop = top;
    else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = Math.min(top, bottom - list.clientHeight);
  };
  // For reduced motion, where no transition ends. Not at mount: the panel
  // scrolls to the model in use by itself.
  const wasShown = useRef(shown);
  useLayoutEffect(() => {
    if (shown && !wasShown.current) reveal();
    wasShown.current = shown;
  }, [shown]);

  return (
    <section ref={ref} data-engine={option.id}>
      <GlassRow
        data-nav
        data-engine-row
        aria-expanded={opens ? shown : undefined}
        aria-pressed={opens ? undefined : current}
        aria-disabled={locked ? true : undefined}
        title={locked}
        onClick={() => {
          if (locked) return;
          if (pickable) onPickEngine(option.id);
          if (opens) onToggle();
        }}
        className="min-h-10 font-medium"
      >
        <EngineIcon engine={option.id} size={17} className="shrink-0" />
        <span className="min-w-0 flex-1 truncate">{name}</span>
        {current && !shown && selectedLabel && (
          <span className="max-w-[50%] shrink-0 truncate text-[12.5px] font-normal text-muted-foreground">{selectedLabel}</span>
        )}
        {current && pickable && <Check aria-hidden className="size-4 shrink-0" />}
        {opens && (
          <ChevronRight
            aria-hidden
            className={cx("size-3.5 shrink-0 text-muted-foreground transition-transform duration-(--k-dur-slow)", shown && "rotate-90")}
          />
        )}
      </GlassRow>
      <Fold open={shown} onOpened={reveal}>
        <div className="pb-1.5">
          <div role="radiogroup" aria-label={name}>
            {sections.map((section) => (
              <div key={section.key || "__flat__"}>
                {section.key && section.rows.length > 0 && (
                  <div data-section-title className={cx(NOTE, "pt-1.5 pb-0.5")}>{sectionTitle(option.id, section.key, t)}</div>
                )}
                {section.rows.map((model) => {
                  const checked = current && model.id === selectedModelId;
                  return (
                    <GlassRow
                      key={model.id || "__default__"}
                      data-nav
                      data-model={model.id}
                      role="radio"
                      checked={checked}
                      aria-checked={checked}
                      aria-disabled={locked ? true : undefined}
                      title={locked}
                      onClick={() => {
                        if (!locked) onPickModel(option.id, model.id);
                      }}
                      className={cx(UNDER_ENGINE, checked ? "font-medium" : "text-foreground/80 hover:text-foreground")}
                    >
                      {/* Whole names, on more lines when long: relay models
                          often differ only at the end. */}
                      <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{model.label}</span>
                    </GlassRow>
                  );
                })}
              </div>
            ))}
          </div>
          {loading && <div role="status" className={cx(NOTE, "py-1.5")}>{t("chat.modelsLoading")}</div>}
          {withChannels && onPickChannel && (
            <ChannelRows
              engineId={option.id}
              channels={channels}
              selectedId={selectedChannelId}
              found={channelsFound}
              locked={locked}
              onPick={onPickChannel}
            />
          )}
        </div>
      </Fold>
    </section>
  );
}

/**
 * The model panel: a search over every engine, then one group per engine, the
 * one in use open. A click picks and leaves the panel open; Enter picks and
 * closes it. Mounted while the panel is open, so each opening starts clean.
 */
export function ModelPanel({
  options,
  value,
  modelsByEngine,
  models,
  onPickModel,
  onPickEngine,
  channelsByEngine,
  selectedChannels,
  onPickChannel,
  onRefresh,
  loadingEngines,
  onClose,
}: {
  options: MenuOption[];
  /** The engine in use. */
  value: string;
  modelsByEngine: Record<string, ModelOption[]>;
  /** Selected model id per engine. */
  models: Record<string, string>;
  onPickModel: (engine: string, id: string) => void;
  /** An engine without a catalog was chosen. */
  onPickEngine: (engine: string) => void;
  channelsByEngine?: Record<string, ChannelOption[]>;
  selectedChannels?: Record<string, string>;
  onPickChannel?: (engine: string, id: string) => void;
  onRefresh?: () => void | Promise<void>;
  loadingEngines?: readonly string[];
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const needle = query.trim().toLowerCase();
  // One group at a time; null when the open one was closed by hand.
  const [openEngine, setOpenEngine] = useState<string | null>(value);
  const rootRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // A pick on another engine makes it the one in use: its group stays open.
  const [lastValue, setLastValue] = useState(value);
  if (lastValue !== value) {
    setLastValue(value);
    setOpenEngine(value);
  }

  const groups = useMemo(
    () => searchEngines(options, modelsByEngine, channelsByEngine, needle, t),
    [options, modelsByEngine, channelsByEngine, needle, t],
  );

  // The model in use is in sight when the panel opens and when the search is
  // cleared; results start from the top.
  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const row = needle
      ? null
      : list.querySelector<HTMLElement>('[data-fold="open"] [data-model][aria-checked="true"]');
    list.scrollTop = row ? Math.max(0, row.offsetTop - (list.clientHeight - row.offsetHeight) / 2) : 0;
  }, [needle]);

  // Escape clears the search first, then closes. On the window, ahead of the
  // popover's own listener on the document.
  const searching = query !== "";
  useEffect(() => {
    if (!searching) return;
    const onEscape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape" || event.isComposing) return;
      event.preventDefault();
      event.stopPropagation();
      setQuery("");
      inputRef.current?.focus();
    };
    window.addEventListener("keydown", onEscape, true);
    return () => window.removeEventListener("keydown", onEscape, true);
  }, [searching]);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
    const target = event.target as HTMLElement;
    const inField = target === inputRef.current;
    const rows = [...(rootRef.current?.querySelectorAll<HTMLElement>("[data-nav]") ?? [])].filter(
      (row) => row.getAttribute("aria-disabled") !== "true" && !row.closest('[data-fold="closed"]'),
    );
    const at = rows.indexOf(target);
    const focus = (row: HTMLElement | undefined) => {
      event.preventDefault();
      row?.focus();
    };

    if (event.key === "ArrowDown") {
      // From the field, straight to the model in use.
      const inUse = needle ? undefined : rows.find((row) => row.dataset.model !== undefined && row.getAttribute("aria-checked") === "true");
      focus(at < 0 ? (inUse ?? rows[0]) : rows[at + 1]);
    } else if (event.key === "ArrowUp") {
      focus(at < 0 ? rows[rows.length - 1] : (rows[at - 1] ?? inputRef.current ?? undefined));
    } else if (event.key === "Enter") {
      const isModel = (row: HTMLElement) => row.dataset.model !== undefined;
      const row = inField ? (needle ? rows.find(isModel) : undefined) : isModel(target) && at >= 0 ? target : undefined;
      if (!row) return;
      event.preventDefault();
      row.click();
      onClose();
    } else if (inField) {
      return;
    } else if (event.key === "Home") {
      focus(rows[0]);
    } else if (event.key === "End") {
      focus(rows[rows.length - 1]);
    } else if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
      const closed = event.key === "ArrowRight" ? "false" : "true";
      if (needle || target.getAttribute("aria-expanded") !== closed) return;
      event.preventDefault();
      target.click();
    } else if (event.key.length === 1 && event.key !== " ") {
      // Typing on a row goes on with the search.
      inputRef.current?.focus();
    }
  };

  return (
    <div ref={rootRef} onKeyDown={onKeyDown} className="flex min-h-0 flex-col">
      <div className="flex h-[38px] shrink-0 items-center gap-[11px] pr-1.5 pl-3">
        <Search aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        <input
          ref={inputRef}
          data-autofocus
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t("chat.modelSearchPlaceholder")}
          aria-label={t("chat.modelSearchPlaceholder")}
          className="min-w-0 flex-1 bg-transparent text-[13.5px] leading-5 text-foreground outline-none placeholder:text-muted-foreground"
        />
        {onRefresh && <RefreshButton onRefresh={onRefresh} />}
      </div>
      <div ref={listRef} data-model-list className="k-thin-scroll relative max-h-[380px] min-h-0 overflow-y-auto">
        {groups.map((view) => {
          const id = view.option.id;
          return (
            <EngineGroup
              key={id}
              view={view}
              current={id === value}
              open={needle !== "" || (openEngine === id && !view.option.disabled)}
              loading={loadingEngines?.includes(id) ?? false}
              selectedModelId={models[id] ?? ""}
              selectedChannelId={selectedChannels?.[id] ?? ""}
              onToggle={() => {
                // Every group is open while searching: its header leaves the
                // search for that engine's whole list.
                setOpenEngine(needle === "" && openEngine === id ? null : id);
                setQuery("");
              }}
              onPickModel={onPickModel}
              onPickEngine={onPickEngine}
              onPickChannel={onPickChannel}
            />
          );
        })}
        {groups.length === 0 && (
          <div role="status" className="px-3 pt-2 pb-3 text-[13.5px] leading-5 text-muted-foreground">
            {t("chat.noMatchingModels")}
          </div>
        )}
      </div>
    </div>
  );
}
