import { useId, useState, type ComponentPropsWithoutRef, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import RefreshCw from "@thock/ui/icons/refresh-cw";
import { ActionFeedbackIcon, useRunningFeedback } from "@thock/ui/components/base/action-feedback";
import { Dropdown, DropdownTrigger } from "@thock/ui/components/base/dropdown/dropdown";
import { GlassPopover, GlassSide } from "@thock/ui/components/base/dropdown/glass-menu";
import { useUiPrefs, type UiPrefs } from "@thock/ui/kit/ui-prefs";
import { Switch } from "@thock/ui/shadcn/switch";
import { cx } from "@thock/ui/utils/cx";
import { formatTokens } from "@thock/ui/utils/format-tokens";
import { normalizeAutoCompactThreshold } from "../../../features/chat/auto-compact-context";
import { CONTEXT_FULL_PCT, CONTEXT_WARN_PCT } from "../../../features/chat/usage-limits";
import { TRAY_BUTTON } from "./tray-styles";

/**
 * How full the conversation is: an icon and "32%" in the tray, and its panel, the same
 * glass list as the other menus. The panel says how much is used, has the
 * few things to do about it side by side, and sets when to compact by itself;
 * what each one does shows beside the panel for the one pointed at.
 */

export type ContextSegment = { label: string; tokens: number };

export type ContextLevel = "normal" | "warn" | "full";

/** Meter color by how full the context is. */
export function contextLevel(pct: number): ContextLevel {
  if (pct >= CONTEXT_FULL_PCT) return "full";
  if (pct >= CONTEXT_WARN_PCT) return "warn";
  return "normal";
}

export const LEVEL_TEXT: Record<ContextLevel, string> = {
  normal: "",
  warn: "text-(--k-low-text)",
  full: "text-(--k-out)",
};
export const LEVEL_BAR: Record<ContextLevel, string> = {
  normal: "bg-foreground",
  warn: "bg-(--k-low)",
  full: "bg-(--k-out)",
};

export interface AutoCompactControl {
  enabled: boolean;
  threshold: number;
  /** No active session: the row stays, inert, and says why. */
  disabled?: boolean;
  onEnabledChange: (enabled: boolean) => void;
  onThresholdChange: (threshold: number) => void;
}

export interface ContextMeterProps {
  /** Share used, 0-100: the figure of the tray and of the panel. */
  pct: number;
  /** Window size in tokens. */
  max: number;
  segments: ContextSegment[];
  onCompact?: () => void;
  onRefresh?: () => void;
  compacting?: boolean;
  refreshing?: boolean;
  canCompact?: boolean;
  /** This agent cannot sum up a chat: both ways to ask stay, inert, and say so. */
  compactUnsupported?: boolean;
  autoCompact?: AutoCompactControl;
  /** Opens the context map; absent = the CLI cannot say what fills it, and
   *  the panel lists the plain figures instead. */
  onManage?: () => void;
  /** Opens a new chat with a summary of this one. */
  onFreshStart?: () => void;
}

const LINES = [12.4, 8.8, 5.2, 1.6];

/** Fills with the conversation. Never round: the round one beside it is the
 *  plan. The shape is a preference (Settings › Appearance). */
function ContextLevelIcon({ pct, look }: { pct: number; look: UiPrefs["contextStyle"] }) {
  const share = Math.max(0, Math.min(100, pct)) / 100;
  // Something is something: the first step shows from the start.
  const lines = share > 0 ? Math.max(1, Math.round(share * LINES.length)) : 0;
  const height = share > 0 ? Math.max(1.5, share * 7.5) : 0;
  return (
    <svg data-context-icon={look} width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden className="shrink-0">
      {look === "lines" &&
        LINES.map((y, index) => (
          <rect key={y} x="2" y={y} width="12" height="2" rx="1" fill="currentColor" opacity={index < lines ? 1 : 0.22} />
        ))}
      {look === "box" && (
        <>
          <rect x="2.25" y="2.25" width="11.5" height="11.5" rx="3.25" stroke="currentColor" strokeWidth="1.5" />
          <rect x="4.25" y={11.75 - height} width="7.5" height={height} rx="1" fill="currentColor" />
        </>
      )}
      {look === "bar" && (
        <>
          <rect x="1" y="4.75" width="14" height="6.5" rx="3.25" fill="currentColor" opacity="0.2" />
          {share > 0 && <rect x="1" y="4.75" width={Math.max(6.5, share * 14)} height="6.5" rx="3.25" fill="currentColor" />}
        </>
      )}
    </svg>
  );
}

function RefreshButton({ refreshing, onRefresh }: { refreshing: boolean; onRefresh: () => void }) {
  const { t } = useTranslation();
  const feedback = useRunningFeedback(refreshing);
  return (
    <button
      type="button"
      data-testid="refresh-usage-btn"
      aria-label={t(refreshing ? "chat.refreshing" : "chat.refreshUsage")}
      aria-disabled={refreshing || undefined}
      onClick={() => !refreshing && onRefresh()}
      className="-my-1 -mr-1.5 flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-lg text-muted-foreground outline-none transition-colors duration-(--k-dur-fast) hover:bg-(--k-glass-hover) hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60"
    >
      <ActionFeedbackIcon icon={RefreshCw} feedback={feedback} spin iconClassName="size-3.5" />
    </button>
  );
}

/** The percentage, typed in place. Keyed by threshold by its parent: a change
 *  from outside remounts it with the right draft. */
function ThresholdInput({ settings }: { settings: AutoCompactControl }) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState(String(settings.threshold));
  const commit = (value: string) => {
    const next = normalizeAutoCompactThreshold(value, settings.threshold);
    setDraft(String(next));
    settings.onThresholdChange(next);
  };
  return (
    <span className="flex h-6 shrink-0 items-center rounded-md px-1.5 text-muted-foreground tabular-nums transition-colors duration-(--k-dur-fast) focus-within:bg-(--k-glass-selected) focus-within:text-foreground hover:bg-(--k-glass-hover)">
      <input
        type="number"
        min={1}
        max={100}
        step={1}
        inputMode="numeric"
        disabled={settings.disabled}
        data-testid="auto-compact-threshold"
        aria-label={t("chat.autoCompactThreshold")}
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={(event) => commit(event.currentTarget.value)}
        onKeyDown={(event) => {
          // Enter saves through the blur.
          if (event.key === "Enter") event.currentTarget.blur();
        }}
        className="w-[3ch] [appearance:textfield] bg-transparent text-right outline-none disabled:cursor-not-allowed [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
      />
      %
    </span>
  );
}

/** One of the few things to do here: a word, all of the same width. */
function ActionButton({ label, ...props }: {
  label: string;
} & Omit<ComponentPropsWithoutRef<"button">, "type" | "className" | "children">) {
  return (
    <button
      type="button"
      className={cx(
        "h-8 min-w-0 flex-1 truncate rounded-lg bg-(--k-glass-hover) px-2 text-[13px] outline-none transition-colors duration-(--k-dur-fast) focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:ring-inset",
        props["aria-disabled"] ? "cursor-not-allowed opacity-45" : "cursor-pointer hover:bg-(--k-glass-selected)",
      )}
      {...props}
    >
      {label}
    </button>
  );
}

type PointedRow = "detail" | "compact" | "fresh" | "auto";

export function ContextMeter({
  pct,
  max,
  segments,
  onCompact,
  onRefresh,
  compacting = false,
  refreshing = false,
  canCompact = true,
  compactUnsupported = false,
  autoCompact,
  onManage,
  onFreshStart,
}: ContextMeterProps) {
  const { t } = useTranslation();
  const { contextStyle, contextPercent } = useUiPrefs();
  const [open, setOpen] = useState(false);
  const [pointed, setPointed] = useState<{ id: PointedRow; row: HTMLElement } | null>(null);
  const switchId = useId();
  const hintId = useId();
  // Once the conversation has used some (or while its panel is open); where
  // there is a map, from the start: a new chat already weighs something.
  if (!open && pct <= 0 && !onManage) return null;

  const level = contextLevel(pct);
  const used = segments.reduce((sum, segment) => sum + segment.tokens, 0);
  const label = `${t("chat.contextWindow")} ${pct}%`;
  const compactInert = !canCompact || compacting || compactUnsupported;
  const autoInert = autoCompact?.disabled || compactUnsupported;
  const pointAt = (id: PointedRow) => {
    const point = (event: { currentTarget: HTMLElement }) => setPointed({ id, row: event.currentTarget });
    return { onMouseEnter: point, onFocus: point };
  };
  const compactHint = t(compactUnsupported ? "chat.compactUnsupported" : "chat.compactContextHint");
  const freshHint = t("chat.freshStart.hint");
  const autoHint = compactUnsupported
    ? compactHint
    : t(autoCompact?.disabled ? "chat.autoCompactNoSession" : "chat.autoCompactHint");

  const lines: ReactNode = [...segments, { label: t("chat.freeSpace"), tokens: Math.max(0, max - used) }].map((line) => (
    <div key={line.label} className="flex justify-between gap-3">
      <dt className="min-w-0 truncate text-muted-foreground">{line.label}</dt>
      <dd className="shrink-0 tabular-nums">{formatTokens(line.tokens)}</dd>
    </div>
  ));

  return (
    <Dropdown
      isOpen={open}
      onOpenChange={(next) => {
        setOpen(next);
        setPointed(null);
      }}
    >
      <DropdownTrigger aria-label={label} title={open ? undefined : label} className={cx(TRAY_BUTTON, "shrink-0")}>
        <span className={cx("flex items-center gap-1.5 whitespace-nowrap tabular-nums", LEVEL_TEXT[level])}>
          <ContextLevelIcon pct={pct} look={contextStyle} />
          {contextPercent && `${pct}%`}
        </span>
      </DropdownTrigger>
      <GlassPopover
        aria-label={t("chat.contextWindow")}
        width={272}
        side={pointed && (
          <GlassSide
            prefer="left"
            width={pointed.id === "detail" ? 220 : 216}
            anchor={pointed.row}
            id={hintId}
            role={pointed.id === "detail" ? "group" : "tooltip"}
            aria-label={pointed.id === "detail" ? t("chat.contextDetail") : undefined}
            className={pointed.id === "detail" ? "p-4" : "p-3"}
          >
            {pointed.id === "detail" ? (
              <dl className="flex flex-col gap-2">{lines}</dl>
            ) : pointed.id === "compact" ? (
              compactHint
            ) : pointed.id === "fresh" ? (
              freshHint
            ) : (
              autoHint
            )}
          </GlassSide>
        )}
      >
        <div className="flex flex-col gap-2 px-3 pt-2 pb-3">
          <div className="flex items-center gap-2 text-[12.5px] leading-6 text-muted-foreground tabular-nums">
            <span className={cx("text-[17px] font-semibold", LEVEL_TEXT[level] || "text-foreground")}>{pct}%</span>
            <span className="min-w-0 flex-1 truncate">
              {t("chat.contextUsedOf", { used: formatTokens(used), max: formatTokens(max) })}
            </span>
            {onRefresh && <RefreshButton refreshing={refreshing} onRefresh={onRefresh} />}
          </div>
          <div className="relative h-1 rounded-full bg-(--k-ring-track)">
            <div
              data-context-bar={level}
              className={cx("h-full rounded-full transition-[width] duration-(--k-dur-slow)", LEVEL_BAR[level])}
              // Something is something: at least a dot.
              style={{ width: pct > 0 ? `max(4px, ${Math.min(100, pct)}%)` : 0 }}
            />
            {autoCompact?.enabled && !autoInert && (
              <span
                data-context-threshold
                aria-hidden
                className="absolute -inset-y-[3px] w-0.5 -translate-x-1/2 rounded-full bg-muted-foreground"
                style={{ left: `${autoCompact.threshold}%` }}
              />
            )}
          </div>
        </div>
        <div className="flex gap-1 px-1.5">
          {onManage ? (
            <ActionButton
              data-testid="context-manage"
              label={t("chat.contextMap.manage")}
              onMouseEnter={() => setPointed(null)}
              onFocus={() => setPointed(null)}
              onClick={() => {
                setOpen(false);
                onManage();
              }}
            />
          ) : (
            <ActionButton
              data-testid="context-detail"
              label={t("chat.contextActions.detail")}
              aria-label={t("chat.contextDetail")}
              aria-expanded={pointed?.id === "detail"}
              {...pointAt("detail")}
              onClick={(event) => setPointed({ id: "detail", row: event.currentTarget })}
            />
          )}
          {onCompact && (
            <ActionButton
              data-testid="compact-context-btn"
              label={t(compacting ? "chat.compacting" : "chat.contextActions.compact")}
              aria-disabled={compactInert || undefined}
              aria-description={compactHint}
              {...pointAt("compact")}
              onClick={() => !compactInert && onCompact()}
            />
          )}
          {onFreshStart && (
            <ActionButton
              data-testid="fresh-start"
              label={t("chat.contextActions.fresh")}
              aria-label={t("chat.freshStart.title")}
              aria-disabled={!canCompact || undefined}
              aria-description={freshHint}
              {...pointAt("fresh")}
              onClick={() => {
                if (!canCompact) return;
                setOpen(false);
                onFreshStart();
              }}
            />
          )}
        </div>
        {autoCompact && (
          <div
            {...pointAt("auto")}
            className={cx(
              "flex min-h-[38px] shrink-0 items-center gap-2 rounded-xl px-3 pt-1 text-[13px] leading-5 text-muted-foreground",
              autoInert && "opacity-45",
            )}
          >
            <label
              htmlFor={switchId}
              className={cx("min-w-0 flex-1 truncate", autoInert ? "cursor-not-allowed" : "cursor-pointer")}
            >
              {t("chat.autoCompactLabel")}
            </label>
            {autoCompact.enabled && !compactUnsupported && <ThresholdInput key={autoCompact.threshold} settings={autoCompact} />}
            {/* aria-disabled, not disabled: it must take focus, or the reason
                shown beside the list could never be read. */}
            <Switch
              id={switchId}
              data-testid="auto-compact-toggle"
              checked={autoCompact.enabled && !compactUnsupported}
              aria-disabled={autoInert || undefined}
              aria-describedby={pointed?.id === "auto" ? hintId : undefined}
              onCheckedChange={(next) => {
                if (!autoInert) autoCompact.onEnabledChange(next);
              }}
              className={autoInert ? "cursor-not-allowed" : "cursor-pointer"}
            />
          </div>
        )}
      </GlassPopover>
    </Dropdown>
  );
}
