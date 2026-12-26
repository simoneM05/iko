import { useRef, type ComponentType, type KeyboardEvent } from "react";
import { PlainButton } from "@thock/ui/components/base/buttons/plain-button";
import { FOCUS, SEGMENT, SEGMENTS, segmentTone } from "@thock/ui/components/application/settings/page-kit";
import { kx } from "@thock/ui/kit/primitives";

/** One page of a menu entry that gathers several. */
export interface SettingsNavTab {
  /** Page key, i.e. its `?page=` value and what the search index points at. */
  key: string;
  label: string;
  icon?: ComponentType<{ className?: string; "aria-hidden"?: boolean | "true" | "false" }>;
  /** Settings-search anchor: a row behind this tab names it as its activator. */
  anchor?: string;
}

/**
 * The tab bar at the top of a settings page. Arrow keys move the choice, Tab
 * enters on the selected one.
 */
export function SettingsTabs({
  label,
  tabs,
  selected,
  onSelect,
}: {
  label: string;
  tabs: SettingsNavTab[];
  selected: string;
  onSelect: (key: string) => void;
}) {
  const barRef = useRef<HTMLDivElement | null>(null);

  const onKeyDown = (event: KeyboardEvent, index: number) => {
    const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (step === 0) return;
    const target = tabs[(index + step + tabs.length) % tabs.length]?.key;
    if (!target) return;
    event.preventDefault();
    onSelect(target);
    barRef.current?.querySelector<HTMLElement>(`[data-tab-key="${target}"]`)?.focus();
  };

  return (
    <div ref={barRef} role="tablist" aria-label={label} className={SEGMENTS}>
      {tabs.map((tab, index) => {
        const active = tab.key === selected;
        const TabIcon = tab.icon;
        return (
          <PlainButton
            key={tab.key}
            role="tab"
            aria-selected={active}
            tabIndex={active ? 0 : -1}
            data-tab-key={tab.key}
            data-setting-anchor={tab.anchor}
            onClick={() => onSelect(tab.key)}
            onKeyDown={(event) => onKeyDown(event, index)}
            className={kx(SEGMENT, "flex items-center gap-2", FOCUS, segmentTone(active))}
          >
            {TabIcon && <TabIcon className="size-4 shrink-0" aria-hidden />}
            <span className="truncate">{tab.label}</span>
          </PlainButton>
        );
      })}
    </div>
  );
}
