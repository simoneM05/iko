import { useId, type CSSProperties, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useCopied } from "@thock/ipc/hooks/use-copied";
import Check from "@thock/ui/icons/check";
import Copy from "@thock/ui/icons/copy";
import { Select, SelectItem } from "@thock/ui/components/base/select/select";
import { Switch } from "@thock/ui/components/base/switch/switch";
import { FOCUS, INK, LIT, LIT_HOVER, OFF, OFF_HOVER, ON_TONE, Segments, toneStyle } from "@thock/ui/components/application/settings/page-kit";
import {
  SettingsCard,
  SettingsRow,
  useSettingsAnchorFlash,
} from "@thock/ui/components/application/settings/settings-rows";
import { RadioGroup, RadioGroupOption } from "@thock/ui/shadcn/radio-group";
import { cn } from "@thock/ui/shadcn/utils";

/** Building blocks of the simple pages: a titled group and its rows, the cards
 *  that are one choice out of a few, the tiles that are a switch. */

/** Trigger of a select in a row. */
export const ROW_SELECT =
  "w-auto max-w-56 rounded-[10px] border-transparent bg-foreground/7 font-medium shadow-none transition-colors hover:bg-foreground/12 dark:bg-foreground/7 dark:hover:bg-foreground/12";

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
      {title && <h2 className="text-heading">{title}</h2>}
      {children}
    </section>
  );
}

/** Where there is no room for both, a row of choices goes under its label. */
export function PrefCard({ children }: { children: ReactNode }) {
  return (
    <SettingsCard
      className={cn(
        "max-sm:[&_[data-settings-row]:has([role=radiogroup],[data-wide])]:flex-wrap max-sm:[&_[data-settings-row]:has([role=radiogroup],[data-wide])]:gap-y-2.5",
        "max-sm:[&_[data-settings-row]:has([role=radiogroup],[data-wide])>div:first-child]:basis-full",
      )}
    >
      {children}
    </SettingsCard>
  );
}

interface RowProps {
  anchor: string;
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
      <Switch aria-label={row.label} isSelected={isSelected} isDisabled={isDisabled} onChange={onChange} />
    </SettingsRow>
  );
}

export interface PrefOption<T extends string = string> {
  id: T;
  label: string;
}

/** Two or three words, all in view. */
export function SegmentRow<T extends string>({
  value,
  options,
  isDisabled,
  onChange,
  ...row
}: RowProps & {
  value: T;
  options: readonly PrefOption<T>[];
  isDisabled?: boolean;
  onChange: (id: T) => void;
}) {
  return (
    <SettingsRow {...row}>
      <Segments
        small
        label={row.label}
        value={value}
        disabled={isDisabled}
        options={options.map(({ id, label }) => ({ value: id, label }))}
        onChange={onChange}
      />
    </SettingsRow>
  );
}

/** More choices than fit in a row: a menu, as wide as its longest one so that
 *  choosing does not change its width. */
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
  const widest = options.reduce((longest, { label }) => (label.length > longest.length ? label : longest), "");
  return (
    <SettingsRow {...row}>
      <Select
        aria-label={row.label}
        selectedKey={value}
        isDisabled={isDisabled}
        onSelectionChange={onChange}
        variant="row"
        triggerClassName={ROW_SELECT}
        renderValue={
          <span
            data-widest={widest}
            className="block min-w-0 truncate text-left before:invisible before:block before:h-0 before:content-[attr(data-widest)]"
          >
            {options.find((option) => option.id === value)?.label ?? value}
          </span>
        }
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

export interface ChoiceCard<T extends string> {
  value: T;
  /** The words that name it, when the content alone does not. */
  name?: string;
  /** What it means, read after the name. */
  line?: string;
  color?: string;
  content: ReactNode;
}

const PLAIN = "#8e98a6";

/** One choice out of a few, as cards: the chosen one is lit in its colour. */
export function ChoiceCards<T extends string>({
  anchor,
  label,
  value,
  cards,
  className,
  cardClassName,
  onChange,
}: {
  anchor: string;
  label: string;
  value: T;
  cards: readonly ChoiceCard<T>[];
  /** Columns of the grid. */
  className: string;
  cardClassName?: string;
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
      className={cn(
        "gap-2.5 rounded-[18px]",
        className,
        flashing && "ring-2 ring-border-focus-ring ring-offset-4 ring-offset-sheet",
      )}
    >
      {cards.map((card) => {
        const on = card.value === value;
        return (
          <RadioGroupOption
            key={card.value}
            value={card.value}
            aria-label={card.name}
            aria-description={card.line}
            style={toneStyle(card.color ?? PLAIN)}
            className={cn(
              "group relative flex min-w-0 cursor-pointer flex-col items-start rounded-[18px] p-4 text-left transition-colors duration-200 motion-reduce:transition-none",
              on ? [LIT, LIT_HOVER] : [OFF, OFF_HOVER],
              cardClassName,
            )}
          >
            {card.content}
            <span
              aria-hidden
              className={cn(
                "absolute top-3.5 right-3.5 grid size-5 place-items-center rounded-full bg-foreground text-background",
                !on && "invisible",
              )}
            >
              <Check className="size-3" />
            </span>
          </RadioGroupOption>
        );
      })}
    </RadioGroup>
  );
}

/** Name and line of a choice card. */
export function ChoiceText({ name, line }: { name: string; line?: string }) {
  return (
    <>
      <span className="text-[15px] leading-5 font-medium">{name}</span>
      {line && <span className="text-small text-foreground/70">{line}</span>}
    </>
  );
}

/** A tile that is one switch: pressing it anywhere turns it. */
export function SwitchTile({
  anchor,
  color,
  mark,
  title,
  line,
  isSelected,
  isDisabled,
  onChange,
}: {
  anchor: string;
  color: string;
  mark: ReactNode;
  title: string;
  line: string;
  isSelected: boolean;
  isDisabled?: boolean;
  onChange: (on: boolean) => void;
}) {
  const flashing = useSettingsAnchorFlash(anchor);
  const lineId = useId();
  const on = isSelected && !isDisabled;
  return (
    <button
      type="button"
      role="switch"
      aria-checked={isSelected}
      aria-label={title}
      aria-describedby={lineId}
      disabled={isDisabled}
      data-setting-anchor={anchor}
      data-lit={on}
      style={toneStyle(color)}
      onClick={() => onChange(!isSelected)}
      className={cn(
        "relative flex h-[132px] w-full min-w-0 cursor-pointer flex-col items-start rounded-[18px] p-4 text-left transition-colors duration-200 disabled:cursor-default motion-reduce:transition-none",
        FOCUS,
        on ? [LIT, LIT_HOVER] : OFF,
        !on && !isDisabled && OFF_HOVER,
        flashing && "ring-2 ring-border-focus-ring",
      )}
    >
      <span className={cn("transition-[color,opacity] duration-200", on ? INK : "text-muted-foreground", isDisabled && "opacity-45")}>
        {mark}
      </span>
      <span className={cn("mt-auto max-w-full truncate text-[15px] leading-5 font-medium", isDisabled && "opacity-45")}>{title}</span>
      <span
        id={lineId}
        className={cn("max-w-full truncate text-small", on ? ON_TONE : "text-muted-foreground", isDisabled && "opacity-45")}
      >
        {line}
      </span>
      <SwitchLook on={isSelected} className={cn("absolute top-3.5 right-3.5", isDisabled && "opacity-45")} />
    </button>
  );
}

/** The switch as a picture, where the whole tile is the control. */
const SwitchLook = ({ on, className }: { on: boolean; className?: string }) => (
  <span
    aria-hidden
    className={cn(
      "inline-flex h-[1.15rem] w-8 items-center rounded-full border border-transparent transition-colors duration-200",
      on ? "bg-primary" : "bg-input dark:bg-input/80",
      className,
    )}
  >
    <span
      className={cn(
        "size-4 rounded-full bg-background transition-transform",
        on ? "translate-x-[calc(100%-2px)] dark:bg-primary-foreground" : "dark:bg-foreground",
      )}
    />
  </span>
);

/** Words that change in place ("Copy" / "Copied"): as wide as the longest, so
 *  the button that holds them keeps its size and stays under the pointer. */
export function SteadyText({ all, children }: { all: readonly string[]; children: string }) {
  const widest = all.reduce((longest, text) => (text.length > longest.length ? text : longest), "");
  return (
    <span
      data-widest={widest}
      className="block text-center before:invisible before:block before:h-0 before:overflow-hidden before:content-[attr(data-widest)]"
    >
      {children}
    </span>
  );
}

/** A value to copy: the text in a quiet well, the button at its end. */
export function CopyField({ value, shown = value, label, mono, className }: {
  value: string;
  shown?: string;
  label: string;
  mono?: boolean;
  className?: string;
}) {
  const { t } = useTranslation();
  const { copied, copy } = useCopied();
  const name = copied ? t("common.copied") : label;
  return (
    <div className={cn("flex h-9 min-w-0 items-center gap-1 rounded-[10px] bg-foreground/7 pr-1 pl-3", className)}>
      <span className={cn("min-w-0 flex-1 truncate text-small select-text", mono && "font-mono")} title={shown}>
        {shown}
      </span>
      <button
        type="button"
        aria-label={name}
        title={name}
        onClick={() => copy(value)}
        className={cn("grid size-7 shrink-0 cursor-pointer place-items-center rounded-lg text-muted-foreground transition-colors hover:bg-foreground/10 hover:text-foreground", FOCUS)}
      >
        {copied ? <Check className="size-4 text-foreground" aria-hidden /> : <Copy className="size-4" aria-hidden />}
      </button>
    </div>
  );
}

/** Text field of a row. */
export const ROW_FIELD =
  "h-9 min-w-0 rounded-[10px] bg-foreground/7 px-3 text-small outline-none placeholder:text-muted-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50";

/** Keys drawn as caps. */
export function Keys({ keys, className, style }: { keys: readonly string[]; className?: string; style?: CSSProperties }) {
  return (
    <span className={cn("inline-flex shrink-0 items-center gap-1.5", className)} style={style}>
      {keys.map((key) => (
        <kbd
          key={key}
          className="inline-grid h-7 min-w-7 place-items-center rounded-lg bg-foreground/8 px-2 font-sans text-[12.5px] capitalize leading-none font-medium text-foreground shadow-[inset_0_-1.5px_0_var(--border)] transition-colors group-hover:bg-foreground/14"
        >
          {key}
        </kbd>
      ))}
    </span>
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
