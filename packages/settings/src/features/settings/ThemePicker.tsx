import type { CSSProperties } from "react";

import { useSettingsAnchorFlash } from "@thock/ui/components/application/settings/settings-rows";
import { cx } from "@thock/ui/utils/cx";
import { normalizeThemeId, themesForScheme } from "@thock/themes/theme";
import type { ThockScheme, ThockTheme } from "@thock/themes/thock-themes";

/** Nome del primo carattere dello stack, senza virgolette né "Variable". */
function fontLabel(stack: string): string {
  return stack.split(",")[0].trim().replace(/^['"]|['"]$/g, "").replace(/ Variable$/, "");
}

/**
 * Miniatura di un tema: barra laterale, conversazione, messaggio, richiesta
 * di permesso, compositore. Mostra i colori di un tema che può non essere
 * quello attivo, quindi li passa come variabili CSS locali sull'elemento
 * (unica eccezione allo stile inline) e le usa con utility Tailwind.
 */
function ThemeThumbnail({ theme }: { theme: ThockTheme }) {
  const vars = {
    "--t-bg": theme.tokens.bg,
    "--t-side": theme.tokens.side,
    "--t-surface": theme.tokens.surface,
    "--t-raised": theme.tokens.raised,
    "--t-bubble": theme.tokens.bubble,
    "--t-accent": theme.tokens.accent,
    "--t-soft": theme.tokens.soft,
    "--t-muted": theme.tokens.muted,
    "--t-warn": theme.tokens.warn,
    "--t-warn-bg": theme.tokens["warn-bg"],
    "--t-warn-line": theme.tokens["warn-line"],
    "--t-line": theme.tokens.line,
  } as CSSProperties;
  return (
    <span
      aria-hidden="true"
      style={vars}
      className="flex h-[78px] w-full gap-[3px] overflow-hidden rounded-md bg-[var(--t-bg)] p-[3px]"
    >
      <span className="flex w-[30%] flex-col gap-1 rounded-sm bg-[var(--t-side)] px-1 py-1.5">
        <span className="block h-1.5 rounded-sm bg-[var(--t-accent)]" />
        <span className="block h-1 w-[70%] rounded-full bg-[var(--t-warn)]" />
        <span className="block h-1 w-[85%] rounded-full bg-[var(--t-muted)]" />
        <span className="block h-1 w-[60%] rounded-full bg-[var(--t-muted)]" />
      </span>
      <span className="flex flex-1 flex-col gap-1 rounded-sm bg-[var(--t-surface)] p-1.5">
        <span className="block h-2 w-1/2 self-end rounded-sm bg-[var(--t-bubble)]" />
        <span className="block h-1 w-[90%] rounded-full bg-[var(--t-soft)]" />
        <span className="block h-1 w-[70%] rounded-full bg-[var(--t-soft)]" />
        <span className="block h-2.5 rounded-sm border border-[var(--t-warn-line)] bg-[var(--t-warn-bg)]" />
        <span className="mt-auto block h-2.5 rounded-sm border border-[var(--t-line)] bg-[var(--t-raised)]" />
      </span>
    </span>
  );
}

/**
 * Scelta del tema per uno schema (Impostazioni › Generali › Aspetto): Classico
 * più i temi disegnati per quello schema, ognuno con la sua miniatura.
 */
export function ThemePicker({
  anchor,
  label,
  description,
  scheme,
  selectedId,
  classicName,
  onSelect,
}: {
  anchor: string;
  label: string;
  description?: string;
  scheme: ThockScheme;
  selectedId: string | undefined;
  /** Nome tradotto di Classico (gli altri temi hanno nomi propri). */
  classicName: string;
  onSelect: (id: string) => void;
}) {
  const flashing = useSettingsAnchorFlash(anchor);
  const current = normalizeThemeId(selectedId, scheme);
  return (
    <div
      data-setting-anchor={anchor}
      className={cx(
        "flex w-full flex-col gap-2.5 border-b border-separator-border py-3 pr-2.5 last:border-b-0",
        flashing && "rounded-2lg ring-2 ring-inset ring-border-focus-ring",
      )}
    >
      <div className="flex min-w-0 flex-col">
        <p className="text-body-regular text-text-primary">{label}</p>
        {description && <p className="text-body-2-regular text-text-secondary">{description}</p>}
      </div>
      <div role="radiogroup" aria-label={label} className="flex flex-wrap gap-2.5">
        {themesForScheme(scheme).map((theme) => {
          const selected = theme.id === current;
          const name = theme.native ? classicName : theme.name;
          return (
            <button
              key={theme.id}
              type="button"
              role="radio"
              aria-checked={selected}
              title={theme.description}
              onClick={() => onSelect(theme.id)}
              className={cx(
                "flex w-[132px] cursor-pointer flex-col gap-1.5 rounded-lg bg-background-primary-default p-1 text-left outline-none",
                "focus-visible:ring-2 focus-visible:ring-border-focus-ring",
                selected
                  ? "ring-2 ring-border-focus-ring"
                  : "ring-1 ring-separator-border hover:ring-border-button-hover",
              )}
            >
              <ThemeThumbnail theme={theme} />
              <span className="flex min-w-0 items-baseline gap-1.5 px-1 pb-0.5">
                <span className="text-body-2-medium text-text-primary">{name}</span>
                <span className="truncate font-mono text-caption-1-regular text-text-tertiary">
                  {fontLabel(theme.tokens["font-ui"])}
                </span>
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
