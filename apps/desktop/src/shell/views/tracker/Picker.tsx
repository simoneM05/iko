import { useId, useState, type KeyboardEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import Check from "lucide-react/dist/esm/icons/check";
import ChevronDown from "lucide-react/dist/esm/icons/chevron-down";
import Search from "lucide-react/dist/esm/icons/search";
import { Popover, PopoverContent, PopoverTrigger } from "@thock/ui/shadcn/popover";
import { Skeleton } from "@thock/ui/shadcn/skeleton";
import { cn } from "@thock/ui/shadcn/utils";

export interface PickerOption {
  value: string;
  label: string;
  icon?: ReactNode;
}

/** Below this, a search field is more to read than the list itself. */
const SEARCH_FROM = 8;
/** Options drawn at once; search reaches the others. */
const MAX_SHOWN = 100;

/**
 * Menu with search that edits one property of an issue. With `multiple` it
 * stays open and each pick toggles; otherwise a pick closes it. Arrow keys
 * move, Enter picks, Esc closes.
 */
export function Picker(props: {
  /** What is being chosen, for screen readers and the search field. */
  label: string;
  /** null while they load. */
  options: PickerOption[] | null;
  selected: string[];
  multiple?: boolean;
  disabled?: boolean;
  note?: string;
  onOpen?: () => void;
  onPick: (value: string) => void;
  className?: string;
  /** Off when the content is already an "add" action. */
  arrow?: boolean;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const id = useId();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const { options } = props;
  const q = query.trim().toLowerCase();
  const found = (options ?? []).filter((o) => !q || o.label.toLowerCase().includes(q));
  const list = found.slice(0, MAX_SHOWN);
  const searchable = (options?.length ?? 0) >= SEARCH_FROM;

  const pick = (value: string) => {
    if (props.disabled) return;
    props.onPick(value);
    if (!props.multiple) setOpen(false);
  };
  const move = (to: number) => {
    const next = Math.max(0, Math.min(list.length - 1, to));
    setActive(next);
    document.getElementById(`${id}-${next}`)?.scrollIntoView({ block: "nearest" });
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "ArrowDown") move(active + 1);
    else if (e.key === "ArrowUp") move(active - 1);
    else if (e.key === "Enter" && list[active]) pick(list[active].value);
    else return;
    e.preventDefault();
  };
  const listProps = {
    "aria-controls": `${id}-list`,
    "aria-activedescendant": list[active] ? `${id}-${active}` : undefined,
    onKeyDown,
  };

  return (
    <Popover
      // Inside the issue dialog, a non-modal popover could not be scrolled.
      modal
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        setQuery("");
        setActive(0);
        if (next) props.onOpen?.();
      }}
    >
      <PopoverTrigger
        className={cn(
          "flex min-h-7 w-full min-w-0 cursor-pointer items-center gap-1.5 rounded-md px-1.5 py-1 text-left text-sm outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring data-[state=open]:bg-accent",
          props.className,
        )}
      >
        <span className="sr-only">{props.label}:</span>
        <span className="min-w-0 flex-1">{props.children}</span>
        {props.arrow !== false && <ChevronDown aria-hidden className="size-3.5 shrink-0 self-start mt-[3px] text-muted-foreground" />}
      </PopoverTrigger>
      <PopoverContent align="start" className="flex max-h-80 w-64 flex-col p-1">
        {searchable && (
          <div className="flex items-center gap-2 border-b px-2 pb-1">
            <Search aria-hidden className="size-4 shrink-0 text-muted-foreground" />
            <input
              role="combobox"
              aria-expanded
              aria-label={t("views.tracker.pick.search", { what: props.label })}
              placeholder={props.label}
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setActive(0);
              }}
              className="h-8 w-full min-w-0 bg-transparent text-sm outline-none"
              {...listProps}
            />
          </div>
        )}
        <div
          id={`${id}-list`}
          role="listbox"
          aria-label={props.label}
          aria-multiselectable={props.multiple || undefined}
          aria-busy={!options || props.disabled || undefined}
          tabIndex={searchable ? -1 : 0}
          className={cn("min-h-0 overflow-y-auto py-1 outline-none", props.disabled && "opacity-60")}
          {...(searchable ? {} : listProps)}
        >
          {!options && (
            <div className="grid gap-2 p-2">
              <Skeleton className="h-4" />
              <Skeleton className="h-4 w-2/3" />
            </div>
          )}
          {options && list.length === 0 && <p className="px-2 py-3 text-center text-sm text-muted-foreground">{t("views.tracker.pick.none")}</p>}
          {list.map((o, i) => (
            <div
              key={o.value}
              id={`${id}-${i}`}
              role="option"
              aria-selected={props.selected.includes(o.value)}
              onPointerMove={() => setActive(i)}
              onClick={() => pick(o.value)}
              className={cn("flex min-h-8 cursor-pointer items-center gap-2 rounded px-2 text-sm", i === active && "bg-accent")}
            >
              {o.icon}
              <span className="min-w-0 flex-1 truncate">{o.label}</span>
              {props.selected.includes(o.value) && <Check aria-hidden className="size-4 shrink-0" />}
            </div>
          ))}
        </div>
        {props.note && <p className="border-t px-2 pt-2 pb-1 text-xs leading-4 text-muted-foreground">{props.note}</p>}
      </PopoverContent>
    </Popover>
  );
}
