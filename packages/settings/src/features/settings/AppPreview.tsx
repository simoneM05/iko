import { useEffect, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import ArrowUp from "@thock/ui/icons/arrow-up";
import type { AppSettings } from "@thock/ipc";
import { findTheme, type ThockTheme } from "@thock/themes/thock-themes";
import { readCachedAppearance, resolveAppearance } from "@thock/themes/theme";
import { useChatColumnWidth } from "@thock/chat/features/chat/chat-column";
import { normalizeFontSize } from "@thock/workbench/features/settings/interface-typography";
import { EngineIcon } from "@thock/ui/components/foundations/icons/engine-icon";
import { useUiPrefs, type UiPrefs } from "@thock/ui/kit/ui-prefs";
import { cn } from "@thock/ui/shadcn/utils";
import { themeVars } from "./ThemePicker";

/** The figures of the picture: made up, the same everywhere. */
const SAMPLE_CONTEXT = 58;
const SAMPLE_LIMIT = 34;

/** Appearance tabs, by the page that holds them. */
type LookTab = "appearance" | "appearanceChat" | "appearanceComposer";

/** How wide the picture draws each column preset (chat-column.ts). */
const COLUMN: Record<number, string> = { 750: "max-w-[300px]", 960: "max-w-[400px]", 1200: "max-w-[500px]", 0: "max-w-none" };

const DARK_QUERY = "(prefers-color-scheme: dark)";
function useSystemDark(): boolean {
  const [dark, setDark] = useState(() => window.matchMedia?.(DARK_QUERY)?.matches ?? false);
  useEffect(() => {
    const media = window.matchMedia?.(DARK_QUERY);
    if (!media) return;
    const update = () => setDark(media.matches);
    update();
    media.addEventListener?.("change", update);
    return () => media.removeEventListener?.("change", update);
  }, []);
  return dark;
}

/** The tabs belong to the settings shell: its own button is what opens one. */
const openTab = (tab: LookTab) =>
  document.querySelector<HTMLElement>(`[role="tab"][data-tab-key="${tab}"]`)?.click();

/**
 * Kitsubi in small, with the choices of Appearance as they are now. Its three
 * parts open the tab that changes them. It stays in view while the page
 * scrolls, on windows tall enough for both.
 */
export function AppPreview({
  tab,
  settings,
  theme: pointed,
  replySize,
}: {
  tab: LookTab;
  /** null while they are read: the look painted last stands in. */
  settings: AppSettings | null;
  /** A theme under the pointer, shown instead of the chosen one. */
  theme?: ThockTheme | null;
  /** Size being dragged, not saved yet. */
  replySize?: number;
}) {
  const { t } = useTranslation();
  const prefs = useUiPrefs();
  const systemDark = useSystemDark();
  const storedWidth = useChatColumnWidth();
  const look = settings ?? readCachedAppearance() ?? { theme: "system" };
  const { scheme, themeId, replyFont } = resolveAppearance(look, systemDark);
  const theme = pointed ?? findTheme(themeId, scheme);
  const column = COLUMN[settings?.chatWideLayout ? 0 : storedWidth] ?? COLUMN[750];
  // The size the chat uses, a touch smaller like the rest of the picture.
  const size = (replySize ?? normalizeFontSize("contentFontSize", settings?.contentFontSize)) * 0.93;
  // A font chosen by hand is already the page's; else each theme has its own.
  const ownFont = !settings?.fontFamily && theme && !theme.native;
  const replyFamily = {
    theme: theme?.native ? undefined : theme?.tokens["font-read"],
    sans: undefined,
    serif: SERIF,
    mono: MONO,
  }[replyFont];
  const row = cn("block truncate rounded-lg px-[9px]", prefs.sidebarDensity === "compact" ? "py-1" : "py-2");
  const sample = t("pages.simple.look.sample.chats", { returnObjects: true }) as string[];

  return (
    <div className="sticky top-0 z-10 -mt-2 -mb-2 bg-sheet pt-2 pb-2.5 [@media(max-height:820px)]:static">
      <div
        data-testid="app-preview"
        data-theme={theme?.id}
        style={{ ...(theme && themeVars(theme)), fontFamily: ownFont ? theme.tokens["font-ui"] : undefined }}
        className="relative flex h-[260px] overflow-hidden rounded-[18px] bg-(--t-side) text-[13px] leading-5 text-(--t-text) transition-colors duration-200 after:pointer-events-none after:absolute after:inset-0 after:rounded-[18px] after:ring-1 after:ring-border after:ring-inset sm:h-[290px]"
      >
        <Zone tab="appearance" current={tab} className="w-[30%] shrink-0 px-3 py-4 sm:w-[27%]">
          <span className="block truncate px-[9px] pt-1 pb-1.5 text-[0.88em] text-(--t-muted)">{t("pages.simple.look.sample.first")}</span>
          {sample.map((name, index) => (
            <span key={name} className={cn(row, index === 0 ? "bg-(--t-sel)" : "text-(--t-soft)")}>
              {name}
            </span>
          ))}
          <span className="block truncate px-[9px] pt-3 pb-1.5 text-[0.88em] text-(--t-muted)">{t("pages.simple.look.sample.second")}</span>
          <span className={cn(row, "text-(--t-soft)")}>{t("pages.simple.look.sample.other")}</span>
        </Zone>
        <div className="flex min-w-0 flex-1 flex-col bg-(--t-surface) transition-colors duration-200">
          <Zone tab="appearanceChat" current={tab} className="min-h-0 flex-1 overflow-hidden px-3 pt-[18px] pb-1 sm:px-5">
            <span className={cn("mx-auto flex flex-col transition-[max-width] duration-300 motion-reduce:transition-none", column)}>
              <span className="max-w-[85%] self-end rounded-[13px] bg-(--t-bubble) px-3 py-[7px] text-(--t-bubble-text)">
                {t("prefs.look.sampleAsk")}
              </span>
              <span className="pt-3.5 leading-[1.55]" style={{ fontFamily: replyFamily, fontSize: `${size}px` }}>
                {t("prefs.look.sampleReplyBefore")}{" "}
                <code className="rounded-[5px] bg-(--t-code) px-1 font-code text-[0.92em]">order.number</code>{" "}
                {t("prefs.look.sampleReplyAfter")}
              </span>
            </span>
          </Zone>
          <Zone tab="appearanceComposer" current={tab} className="shrink-0 px-3 pt-3 pb-4 sm:px-5">
            <span
              className={cn(
                "mx-auto block rounded-[14px] bg-(--t-raised) px-[13px] py-[11px] ring-1 ring-(--t-line) transition-[max-width] duration-300 motion-reduce:transition-none",
                column,
              )}
            >
              <span className="block truncate text-(--t-muted)">
                {prefs.composerHints ? t("chat.inputPlaceholder") : t("prefs.look.sampleField")}
              </span>
              <span className="mt-[13px] flex items-center gap-[11px] text-[0.94em] text-(--t-soft)">
                <span className="mr-auto flex items-center gap-1.5">
                  {prefs.modelLabel !== "name" && <EngineIcon engine="claude" size={15} />}
                  {prefs.modelLabel !== "icon" && "Opus"}
                </span>
                <LimitRing pct={SAMPLE_LIMIT} size={14} stroke={2} />
                <span className="flex items-center gap-1.5">
                  <ContextPicture style={prefs.contextStyle} size={14} />
                  {prefs.contextPercent && `${SAMPLE_CONTEXT}%`}
                </span>
                <span className="grid size-6 place-items-center rounded-full bg-(--t-accent) text-(--t-on-accent)">
                  <ArrowUp className="size-3.5" aria-hidden />
                </span>
              </span>
            </span>
          </Zone>
        </div>
      </div>
    </div>
  );
}

/** Same families as thock-mapping.css gives the replies. */
export const SERIF = '"Newsreader Variable", Georgia, serif';
export const MONO = "var(--font-mono)";

const ZONE_NAME: Record<LookTab, string> = { appearance: "app", appearanceChat: "chat", appearanceComposer: "composer" };

function Zone({ tab, current, className, children }: { tab: LookTab; current: LookTab; className: string; children: ReactNode }) {
  const { t } = useTranslation();
  const on = tab === current;
  return (
    <button
      type="button"
      aria-label={t(`pages.simple.look.zone.${ZONE_NAME[tab]}`)}
      aria-current={on || undefined}
      onClick={() => {
        if (!on) openTab(tab);
      }}
      className={cn(
        "relative block cursor-pointer text-left outline-none select-none",
        "after:pointer-events-none after:absolute after:inset-[5px] after:rounded-xl after:ring-[1.5px] after:ring-(--t-accent) after:transition-opacity after:duration-150",
        on ? "after:opacity-55" : "after:opacity-0",
        "hover:after:opacity-100 focus-visible:after:opacity-100",
        className,
      )}
    >
      {children}
    </button>
  );
}

function ContextPicture({ style, size }: { style: UiPrefs["contextStyle"]; size: number }) {
  if (style === "bar") {
    return (
      <svg width={size * 2} height={size} viewBox="0 0 32 16" fill="currentColor" aria-hidden>
        <rect x="0" y="5" width="32" height="6" rx="3" opacity=".3" />
        <rect x="0" y="5" width="18.5" height="6" rx="3" />
      </svg>
    );
  }
  if (style === "box") {
    return (
      <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden>
        <rect x="1.25" y="1.25" width="13.5" height="13.5" rx="3.5" stroke="currentColor" strokeWidth="1.5" />
        <rect x="3.75" y="6.75" width="8.5" height="5.5" rx="1" fill="currentColor" />
      </svg>
    );
  }
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="currentColor" aria-hidden>
      {[1, 5].map((y) => (
        <rect key={y} x="1" y={y} width="14" height="2.2" rx="1.1" opacity=".3" />
      ))}
      {[9, 13].map((y) => (
        <rect key={y} x="1" y={y} width="14" height="2.2" rx="1.1" />
      ))}
    </svg>
  );
}

export function LimitRing({ pct, size, stroke }: { pct: number; size: number; stroke: number }) {
  const radius = (size - stroke) / 2;
  const length = 2 * Math.PI * radius;
  const at = { cx: size / 2, cy: size / 2, r: radius };
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} fill="none" stroke="currentColor" strokeWidth={stroke} aria-hidden>
      <circle {...at} opacity=".2" />
      <circle
        {...at}
        strokeLinecap="round"
        strokeDasharray={`${(length * pct) / 100} ${length}`}
        transform={`rotate(-90 ${size / 2} ${size / 2})`}
      />
    </svg>
  );
}
