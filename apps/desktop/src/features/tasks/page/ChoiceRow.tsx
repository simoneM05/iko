import type { IconName } from "@thock/ui/kit/icons";
import { PropertyRow } from "@thock/ui/kit/panel-page";
import { Icon } from "@thock/ui/kit/primitives";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@thock/ui/shadcn/select";

/** How a value looks in the right part of the dialog. */
export const VALUE = "flex h-9 w-full min-w-0 items-center gap-2.5 rounded-[9px] px-2 text-[14px] text-fg-1 hover:bg-hover";

/** A list cannot hold "" as a value. */
const NONE = "none";

/** One property chosen from a list. `null` is its "none". */
export function ChoiceRow<T extends string>({ label, icon, value, choices, onPick }: {
  label: string;
  icon: IconName;
  value: T | null;
  choices: readonly { value: T | null; text: string }[];
  onPick: (value: T | null) => void;
}) {
  const text = choices.find((c) => c.value === value)?.text ?? value ?? "";
  return (
    <PropertyRow label={label}>
      <Select value={value ?? NONE} onValueChange={(next) => onPick(next === NONE ? null : (next as T))}>
        <SelectTrigger
          aria-label={`${label}, ${text}`}
          className={`${VALUE} justify-start border-0 bg-transparent py-0 shadow-none data-[size=default]:h-9 focus-visible:ring-2 focus-visible:ring-ring dark:bg-transparent dark:hover:bg-hover [&>svg:last-child]:hidden`}
        >
          <Icon name={icon} className="text-panel-dim" />
          <SelectValue>{text}</SelectValue>
        </SelectTrigger>
        <SelectContent position="popper" align="start" className="max-h-[min(18rem,var(--radix-select-content-available-height))]">
          {choices.map((choice) => (
            <SelectItem key={choice.value ?? NONE} value={choice.value ?? NONE}>
              {choice.text}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </PropertyRow>
  );
}
