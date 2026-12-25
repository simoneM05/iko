import type { CSSProperties } from "react";
import { terminalTheme } from "../appearance";
import { BOLD, DEFAULT, DIM, HIDDEN, INVERSE, ITALIC, RGB, STRIKE, UNDERLINE, type Span } from "./screen";

/** The 16 named colours as CSS variables on the list of blocks: a change of
 *  theme sets them again and no line is drawn twice. */
export function paletteVars(): CSSProperties {
  const theme = terminalTheme();
  const names = ["black", "red", "green", "yellow", "blue", "magenta", "cyan", "white"] as const;
  const bright = ["brightBlack", "brightRed", "brightGreen", "brightYellow", "brightBlue", "brightMagenta", "brightCyan", "brightWhite"] as const;
  // The plain dark-theme red and blue are too dark for text on glass.
  const dark = document.documentElement.classList.contains("dark");
  const vars: Record<string, string> = {};
  names.forEach((name, i) => {
    const light = theme[bright[i]] ?? "";
    vars[`--ansi-${i}`] = (dark && i >= 1 && i <= 6 ? light : theme[name]) ?? "";
    // "Bright black" is the grey of secondary text.
    vars[`--ansi-${i + 8}`] = i === 0 ? "var(--muted-foreground)" : light;
  });
  return vars as CSSProperties;
}

export function cssColor(color: number): string | undefined {
  if (color === DEFAULT) return undefined;
  if (color >= RGB) return `#${(color - RGB).toString(16).padStart(6, "0")}`;
  if (color < 16) return `var(--ansi-${color})`;
  if (color >= 232) {
    const grey = 8 + (color - 232) * 10;
    return `rgb(${grey} ${grey} ${grey})`;
  }
  const n = color - 16;
  const level = (v: number) => (v === 0 ? 0 : 55 + v * 40);
  return `rgb(${level(Math.floor(n / 36))} ${level(Math.floor(n / 6) % 6)} ${level(n % 6)})`;
}

export function spanStyle({ fg, bg, flags }: Span): CSSProperties | undefined {
  if (fg === DEFAULT && bg === DEFAULT && flags === 0) return undefined;
  const style: CSSProperties = {};
  let color = cssColor(fg);
  let background = cssColor(bg);
  if (flags & INVERSE) [color, background] = [background ?? "var(--background)", color ?? "var(--foreground)"];
  if (flags & HIDDEN) color = "transparent";
  if (color) style.color = color;
  if (background) style.backgroundColor = background;
  if (flags & BOLD) style.fontWeight = 600;
  if (flags & DIM) style.opacity = 0.65;
  if (flags & ITALIC) style.fontStyle = "italic";
  const lines = [flags & UNDERLINE && "underline", flags & STRIKE && "line-through"].filter(Boolean);
  if (lines.length > 0) style.textDecorationLine = lines.join(" ");
  return style;
}
