import type { ComponentProps, ReactNode } from "react";
import { Select, SelectItem } from "@thock/ui/components/base/select/select";
import { Switch } from "@thock/ui/components/base/switch/switch";
import {
  SettingsCard,
  SettingsRow,
  SettingsSectionLabel,
  useSettingsAnchorFlash,
} from "@thock/ui/components/application/settings/settings-rows";
import { RadioGroup, RadioGroupOption } from "@thock/ui/shadcn/radio-group";
import { kx } from "@thock/ui/kit/primitives";

/** Building blocks of General and Appearance: a titled group, its rows, the
 *  cards that show a choice instead of naming it. */

export const QUIET_SELECT = "w-auto border-transparent bg-transparent shadow-none hover:bg-hover dark:bg-transparent dark:hover:bg-hover";

type RowIcon = ComponentProps<typeof SettingsRow>["icon"];

/** Page body: groups 32px apart, a failed read or save on top. */
export function PrefPage({ error, children }: { error?: string | null; children: ReactNode }) {
  return (
    <div className="flex w-full flex-col gap-8">
      {error && (
        <p role="alert" className="text-ui text-error">
          {error}
        </p>
      )}
      {children}
    </div>
  );
}

export function PrefGroup({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3">
      {title && <SettingsSectionLabel>{title}</SettingsSectionLabel>}
      {children}
    </section>
  );
}

export function PrefCard({ children }: { children: ReactNode }) {
  return <SettingsCard flat>{children}</SettingsCard>;
}

interface RowProps {
  anchor: string;
  icon?: RowIcon;
  label: string;
  description?: string;
}

export function SwitchRow({
  isSelected,
  isDisabled,
  onChange,
  ...row
}: RowProps & { isSelected: boolean; isDisabled?: boolean; onChange: (on: boolean) => void }) {
  return (
    <SettingsRow {...row}>
      <Switch size="sm" aria-label={row.label} isSelected={isSelected} isDisabled={isDisabled} onChange={onChange} />
    </SettingsRow>
  );
}

export interface PrefOption {
  id: string;
  label: string;
}

export function SelectRow({
  value,
  options,
  isDisabled,
  onChange,
  ...row
}: RowProps & {
  value: string;
  options: readonly PrefOption[];
  isDisabled?: boolean;
  onChange: (id: string) => void;
}) {
  return (
    <SettingsRow {...row}>
      <Select
        aria-label={row.label}
        selectedKey={value}
        isDisabled={isDisabled}
        onSelectionChange={onChange}
        variant="row"
        triggerClassName={QUIET_SELECT}
      >
        {options.map((option) => (
          <SelectItem key={option.id} id={option.id}>
            {option.label}
          </SelectItem>
        ))}
      </Select>
    </SettingsRow>
  );
}

export interface PickCard<T extends string> {
  value: T;
  label: string;
  /** What the choice looks like; decoration for the name under it. */
  picture: ReactNode;
}

/** Radio group drawn as cards: the picture, then the name with its dot. */
export function PickCards<T extends string>({
  anchor,
  label,
  value,
  cards,
  height = "h-32",
  onChange,
}: {
  anchor: string;
  label: string;
  value: T;
  cards: readonly PickCard<T>[];
  height?: string;
  onChange: (value: T) => void;
}) {
  const flashing = useSettingsAnchorFlash(anchor);
  return (
    <RadioGroup
      aria-label={label}
      data-setting-anchor={anchor}
      value={value}
      onValueChange={(next) => onChange(next as T)}
      orientation="horizontal"
      className={kx(
        "grid gap-3.5 rounded-xl",
        cards.length === 2 ? "grid-cols-2" : "grid-cols-3",
        flashing && "ring-2 ring-border-focus-ring ring-offset-4 ring-offset-sheet",
      )}
    >
      {cards.map((card) => {
        const on = card.value === value;
        return (
          <RadioGroupOption
            key={card.value}
            value={card.value}
            aria-label={card.label}
            className="group flex min-w-0 cursor-pointer flex-col gap-2 rounded-xl text-left"
          >
            <span
              aria-hidden
              className={kx(
                "relative flex w-full items-center justify-center overflow-hidden rounded-xl bg-raised transition-shadow duration-(--k-dur-fast)",
                height,
                on ? "ring-2 ring-fg-1" : "ring-1 ring-line group-hover:ring-line-strong",
              )}
            >
              {card.picture}
            </span>
            <span className={kx("flex items-center gap-2 px-px text-ui", on ? "font-medium text-fg-1" : "text-fg-2")}>
              <span
                aria-hidden
                className={kx("size-3.5 shrink-0 rounded-full", on ? "border-[4.5px] border-fg-1" : "border-[1.5px] border-fg-3")}
              />
              <span className="truncate">{card.label}</span>
            </span>
          </RadioGroupOption>
        );
      })}
    </RadioGroup>
  );
}

/** "Back to the defaults" of one tab, shown only once something changed. */
export function ResetTab({ show, label, onReset }: { show: boolean; label: string; onReset: () => void }) {
  if (!show) return null;
  return (
    <button
      type="button"
      onClick={onReset}
      className="cursor-pointer self-start rounded-sm text-ui text-fg-2 underline underline-offset-[3px] hover:text-fg-1"
    >
      {label}
    </button>
  );
}
