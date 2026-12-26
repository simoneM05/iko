/**
 * Which engine a page is about: marks only, all the same width, so the bar
 * never moves under the pointer when another one is chosen. The page writes
 * the chosen name next to its title (HeaderSubtitle).
 */
import { useState, type ReactNode } from "react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "../../../shadcn/dropdown-menu";
import { cn } from "../../../shadcn/utils";
import { EngineIcon } from "../../foundations/icons/engine-icon";
import { CLI_DISPLAY_NAMES } from "../../foundations/icons/engine-brands";
import { FOCUS, segmentTone } from "./page-kit";

const ROW = 5;

/** The engines in the row: the first ones, the chosen one always among them. */
export function barEngines<T extends string>(ids: T[], active: T | null): T[] {
  if (ids.length <= ROW) return ids;
  const bar = ids.slice(0, ROW - 1);
  if (active && !bar.includes(active)) bar[bar.length - 1] = active;
  return bar;
}

export function EngineBar<T extends string>({ ids, active, onSelect, label, moreLabel, menu }: {
  ids: T[];
  active: T | null;
  onSelect: (id: T) => void;
  label: string;
  moreLabel: (hidden: number) => string;
  /** Items of the menu behind "+N": every engine, with what the page knows of it. */
  menu: () => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  if (ids.length === 0) return null;
  const bar = barEngines(ids, active);
  const hidden = ids.length - bar.length;
  return (
    <div role="group" aria-label={label} className="flex h-10 shrink-0 items-center gap-0.5 rounded-[13px] bg-muted p-[3px] dark:bg-card">
      {bar.map((id) => (
        <button
          key={id}
          type="button"
          title={CLI_DISPLAY_NAMES[id] ?? id}
          aria-label={CLI_DISPLAY_NAMES[id] ?? id}
          aria-pressed={id === active}
          onClick={() => onSelect(id)}
          className={cn("grid h-[34px] w-[38px] cursor-pointer place-items-center rounded-[10px] transition-colors duration-150", FOCUS, segmentTone(id === active))}
        >
          <EngineIcon engine={id} size={18} />
        </button>
      ))}
      {hidden > 0 ? (
        <DropdownMenu open={open} onOpenChange={setOpen}>
          <DropdownMenuTrigger
            aria-label={moreLabel(hidden)}
            className={cn("h-[34px] cursor-pointer rounded-[10px] px-2.5 text-small font-medium text-muted-foreground hover:text-foreground data-[state=open]:bg-accent data-[state=open]:text-foreground", FOCUS)}
          >
            +{hidden}
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" sideOffset={8} className="w-[352px] max-w-[calc(100vw-32px)] rounded-2xl p-1.5">
            {menu()}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
    </div>
  );
}
