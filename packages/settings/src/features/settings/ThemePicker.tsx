import type { CSSProperties } from "react";
import { useTranslation } from "react-i18next";
import { normalizeThemeId, themesForScheme } from "@thock/themes/theme";
import type { ThockScheme, ThockTheme } from "@thock/themes/thock-themes";
import { RadioGroup, RadioGroupOption } from "@thock/ui/shadcn/radio-group";
import { cn } from "@thock/ui/shadcn/utils";

/** A theme's own colours as local variables: it may not be the one in use, so
 *  the utilities of the picture read these and not the page's tokens. */
export function themeVars({ tokens }: ThockTheme): CSSProperties {
  return {
    "--t-side": tokens.side,
    "--t-surface": tokens.surface,
    "--t-raised": tokens.raised,
    "--t-bubble": tokens.bubble,
    // A bubble in the accent colour carries the accent's text.
    "--t-bubble-text": tokens.bubble === tokens.accent ? tokens["on-accent"] : tokens.text,
    "--t-sel": tokens.sel,
    "--t-text": tokens.text,
    "--t-soft": tokens.soft,
    "--t-muted": tokens.muted,
    "--t-accent": tokens.accent,
    "--t-on-accent": tokens["on-accent"],
    "--t-line": tokens.line,
    "--t-code": tokens["code-bg"],
  } as CSSProperties;
}

/**
 * The themes of one scheme, each drawn with its own colours and its own font:
 * the shipped ones and any registered later (thock-themes.ts). Pointing at one
 * shows it in the picture above the gallery, choosing it applies it.
 */
export function ThemeGallery({
  label,
  scheme,
  selectedId,
  onPreview,
  onSelect,
}: {
  label: string;
  scheme: ThockScheme;
  selectedId: string | undefined;
  onPreview: (theme: ThockTheme | null) => void;
  onSelect: (id: string) => void;
}) {
  const { t } = useTranslation();
  const current = normalizeThemeId(selectedId, scheme);
  return (
    <RadioGroup
      aria-label={label}
      orientation="horizontal"
      value={current}
      onValueChange={(id) => {
        onPreview(null);
        onSelect(id);
      }}
      onPointerLeave={() => onPreview(null)}
      className="grid-cols-[repeat(auto-fit,minmax(128px,1fr))] gap-3"
    >
      {themesForScheme(scheme).map((theme) => (
        <RadioGroupOption
          key={theme.id}
          value={theme.id}
          style={{ ...themeVars(theme), fontFamily: theme.tokens["font-ui"] }}
          onPointerEnter={() => onPreview(theme)}
          className={cn(
            "relative flex h-[104px] min-w-0 cursor-pointer flex-col overflow-hidden rounded-2xl bg-(--t-surface) py-[13px] pr-3.5 pl-[36%] text-left text-(--t-text) ring-offset-2 ring-offset-sheet transition-shadow duration-150",
            theme.id === current ? "ring-2 ring-foreground" : "ring-1 ring-border ring-offset-0 hover:ring-2 hover:ring-foreground/35 hover:ring-offset-2",
          )}
        >
          <span aria-hidden className="absolute inset-y-0 left-0 w-[26%] border-r border-(--t-line) bg-(--t-side)" />
          <span aria-hidden className="h-2 w-[58%] rounded-full bg-(--t-text) opacity-75" />
          <span aria-hidden className="mt-[7px] h-2 w-[44%] rounded-full bg-(--t-text) opacity-28" />
          <span aria-hidden className="absolute top-3 right-3 size-[13px] rounded-full bg-(--t-accent)" />
          <span className="mt-auto max-w-full truncate text-ui font-medium">
            {theme.native ? t("settings.themeClassic") : theme.name}
          </span>
        </RadioGroupOption>
      ))}
    </RadioGroup>
  );
}
