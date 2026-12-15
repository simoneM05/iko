import { useRef, type CSSProperties, type KeyboardEvent } from "react";

import { Select, SelectItem } from "@thock/ui/components/base/select/select";
import { kx } from "@thock/ui/kit/primitives";
import { normalizeThemeId, themesForScheme } from "@thock/themes/theme";
import type { ThockScheme, ThockTheme } from "@thock/themes/thock-themes";

/** Nome del primo carattere dello stack, senza virgolette né "Variable". */
function fontLabel(stack: string): string {
  return stack.split(",")[0].trim().replace(/^['"]|['"]$/g, "").replace(/ Variable$/, "");
}

/**
 * Campione di un tema: tre puntini con i colori veri del tema (barra laterale,
 * foglio, accento), gli stessi che usava la vecchia miniatura. Il tema può non
 * essere quello attivo, quindi i colori arrivano come variabili CSS locali
 * sull'elemento (unica eccezione allo stile inline) e le utility le leggono.
 */
function ThemeSwatch({ theme }: { theme: ThockTheme }) {
  const vars = {
    "--t-side": theme.tokens.side,
    "--t-surface": theme.tokens.surface,
    "--t-accent": theme.tokens.accent,
  } as CSSProperties;
  const dot = "size-2 rounded-full ring-1 ring-inset ring-black/10";
  return (
    <span aria-hidden="true" style={vars} className="inline-flex shrink-0 items-center gap-0.5">
      <span className={kx(dot, "bg-[var(--t-side)]")} />
      <span className={kx(dot, "bg-[var(--t-surface)]")} />
      <span className={kx(dot, "bg-[var(--t-accent)]")} />
    </span>
  );
}

/**
 * Scelta del tema per uno schema (Impostazioni › Generali › Aspetto): un menu
 * con Classico più i temi disegnati per quello schema. Il pulsante mostra il
 * campione e il nome del tema scelto; ogni voce aggiunge il carattere del tema.
 */
export function ThemeSelect({
  label,
  scheme,
  selectedId,
  classicName,
  onSelect,
}: {
  label: string;
  scheme: ThockScheme;
  selectedId: string | undefined;
  /** Nome tradotto di Classico (gli altri temi hanno nomi propri). */
  classicName: string;
  onSelect: (id: string) => void;
}) {
  const themes = themesForScheme(scheme);
  const current = normalizeThemeId(selectedId, scheme);
  const currentTheme = themes.find((theme) => theme.id === current);
  const nameOf = (theme: ThockTheme) => (theme.native ? classicName : theme.name);
  return (
    <Select
      aria-label={label}
      variant="row"
      triggerClassName="w-auto min-w-36"
      selectedKey={current}
      onSelectionChange={(key) => {
        if (key != null) onSelect(String(key));
      }}
      renderValue={
        currentTheme ? (
          <>
            <ThemeSwatch theme={currentTheme} />
            <span className="truncate">{nameOf(currentTheme)}</span>
          </>
        ) : undefined
      }
    >
      {themes.map((theme) => (
        <SelectItem key={theme.id} id={theme.id} textValue={nameOf(theme)}>
          <ThemeSwatch theme={theme} />
          <span className="min-w-0 flex-1 truncate">{nameOf(theme)}</span>
          <span className="shrink-0 font-code text-caption font-normal text-fg-3">
            {fontLabel(theme.tokens["font-ui"])}
          </span>
        </SelectItem>
      ))}
    </Select>
  );
}

export interface SegmentOption<T extends string> {
  value: T;
  label: string;
}

/**
 * Controllo a segmenti (28px): binario bg-hover, segmento scelto bg-sheet con
 * una riga da 1px. È un gruppo di radio: le frecce spostano la scelta e il
 * fuoco, Tab entra solo sul segmento scelto.
 */
export function SegmentedControl<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: readonly SegmentOption<T>[];
  onChange: (value: T) => void;
}) {
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  const selectedIndex = options.findIndex((option) => option.value === value);
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step =
      event.key === "ArrowRight" || event.key === "ArrowDown"
        ? 1
        : event.key === "ArrowLeft" || event.key === "ArrowUp"
          ? -1
          : 0;
    if (step === 0) return;
    event.preventDefault();
    const from = selectedIndex < 0 ? 0 : selectedIndex;
    const next = (from + step + options.length) % options.length;
    onChange(options[next]!.value);
    refs.current[next]?.focus();
  };
  return (
    <div
      role="radiogroup"
      aria-label={label}
      onKeyDown={onKeyDown}
      className="inline-flex h-7 shrink-0 items-center gap-0.5 rounded-md bg-hover p-0.5"
    >
      {options.map((option, index) => {
        const selected = option.value === value;
        return (
          <button
            key={option.value}
            ref={(el) => {
              refs.current[index] = el;
            }}
            type="button"
            role="radio"
            aria-checked={selected}
            tabIndex={selected || (selectedIndex < 0 && index === 0) ? 0 : -1}
            onClick={() => onChange(option.value)}
            className={kx(
              "h-6 cursor-pointer rounded-[5px] border px-2.5 text-ui",
              "transition-colors duration-(--k-dur-instant)",
              selected
                ? "border-line bg-sheet text-fg-1"
                : "border-transparent text-fg-2 hover:text-fg-1",
            )}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
