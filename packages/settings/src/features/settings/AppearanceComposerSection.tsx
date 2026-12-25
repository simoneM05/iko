import { useTranslation } from "react-i18next";
import ArrowUp from "lucide-react/dist/esm/icons/arrow-up";
import ShieldCheck from "lucide-react/dist/esm/icons/shield-check";
import { EngineIcon } from "@thock/ui/components/foundations/icons/engine-icon";
import { CLI_DISPLAY_NAMES } from "@thock/ui/components/foundations/icons/engine-brands";
import { setUiPref, UI_PREFS_DEFAULTS, useUiPrefs, writeUiPrefs, type UiPrefs } from "@thock/ui/kit/ui-prefs";
import { PickCards, PrefCard, PrefGroup, PrefPage, ResetTab, SelectRow, SwitchRow } from "./pref-rows";

/** The figures of the pictures: made up, the same everywhere. */
const SAMPLE_CONTEXT = 32;
const SAMPLE_LIMITS = [
  { engine: "claude", pct: 34 },
  { engine: "codex", pct: 12 },
  { engine: "kimi", pct: 8 },
] as const;

const KEYS = [
  "contextStyle",
  "contextPercent",
  "limitsStyle",
  "modelLabel",
  "shortcutHints",
  "composerHints",
] as const satisfies readonly (keyof UiPrefs)[];

/** Appearance › Message box: the gauges and labels around the text field. */
export function AppearanceComposerSection() {
  const { t } = useTranslation();
  const prefs = useUiPrefs();
  return (
    <PrefPage>
      <ComposerPicture prefs={prefs} />

      <PrefGroup title={t("prefs.look.context")}>
        <PickCards
          anchor="contextStyle"
          label={t("prefs.look.context")}
          value={prefs.contextStyle}
          cards={(["lines", "box", "bar"] as const).map((style) => ({
            value: style,
            label: t(`prefs.look.contextStyle.${style}`),
            picture: (
              <span className="flex items-center gap-3 text-[20px] text-fg-1">
                <ContextPicture style={style} size={24} />
                {prefs.contextPercent && `${SAMPLE_CONTEXT}%`}
              </span>
            ),
          }))}
          onChange={(style) => setUiPref("contextStyle", style)}
        />
        <PrefCard>
          <SwitchRow
            anchor="contextPercent"
            label={t("prefs.look.percent")}
            isSelected={prefs.contextPercent}
            onChange={(on) => setUiPref("contextPercent", on)}
          />
        </PrefCard>
      </PrefGroup>

      <PrefGroup title={t("prefs.look.limits")}>
        <PickCards
          anchor="limitsStyle"
          label={t("prefs.look.limits")}
          value={prefs.limitsStyle}
          cards={[
            {
              value: "ring",
              label: t("prefs.look.limitsStyle.ring"),
              picture: (
                <span className="relative flex items-center justify-center text-[17px] font-semibold text-fg-1">
                  <Ring pct={SAMPLE_LIMITS[0].pct} size={76} stroke={6} />
                  <span className="absolute">{SAMPLE_LIMITS[0].pct}%</span>
                </span>
              ),
            },
            {
              value: "numbers",
              label: t("prefs.look.limitsStyle.numbers"),
              picture: (
                <span className="flex w-full flex-col gap-2 px-7 text-ui text-fg-1">
                  {SAMPLE_LIMITS.map(({ engine, pct }) => (
                    <span key={engine} className="flex items-center gap-2.5">
                      <EngineIcon engine={engine} size={14} />
                      <span className="min-w-0 flex-1 truncate">{CLI_DISPLAY_NAMES[engine]}</span>
                      <span className="k-tnum font-semibold">{pct}%</span>
                    </span>
                  ))}
                </span>
              ),
            },
          ]}
          onChange={(style) => setUiPref("limitsStyle", style)}
        />
      </PrefGroup>

      <PrefGroup title={t("prefs.look.modelAndHints")}>
        <PrefCard>
          <SelectRow
            anchor="modelLabel"
            label={t("prefs.look.model")}
            value={prefs.modelLabel}
            options={(["both", "name", "icon"] as const).map((id) => ({
              id,
              label: t(`prefs.look.modelLabel.${id}`),
            }))}
            onChange={(id) => setUiPref("modelLabel", id as UiPrefs["modelLabel"])}
          />
          <SwitchRow
            anchor="uiShortcutHints"
            label={t("prefs.look.shortcutHints")}
            isSelected={prefs.shortcutHints === "always"}
            onChange={(on) => setUiPref("shortcutHints", on ? "always" : "hover")}
          />
          <SwitchRow
            anchor="uiComposerHints"
            label={t("prefs.look.composerHints")}
            isSelected={prefs.composerHints}
            onChange={(on) => setUiPref("composerHints", on)}
          />
        </PrefCard>
      </PrefGroup>

      <ResetTab
        show={KEYS.some((key) => prefs[key] !== UI_PREFS_DEFAULTS[key])}
        label={t("prefs.look.reset")}
        onReset={() =>
          writeUiPrefs({ ...prefs, ...Object.fromEntries(KEYS.map((key) => [key, UI_PREFS_DEFAULTS[key]])) })
        }
      />
    </PrefPage>
  );
}

function ComposerPicture({ prefs }: { prefs: UiPrefs }) {
  const { t } = useTranslation();
  return (
    <div aria-hidden className="flex justify-center rounded-xl border border-line bg-sheet px-5 py-6 text-ui select-none">
      <div className="w-full max-w-[460px] rounded-2xl border border-line bg-frame p-1">
        <div className="flex h-11 items-center gap-2.5 rounded-xl border border-line bg-raised pr-2 pl-3.5">
          <span className="min-w-0 flex-1 truncate text-fg-2">
            {prefs.composerHints ? t("chat.inputPlaceholder") : t("prefs.look.sampleField")}
          </span>
          {prefs.modelLabel !== "name" && <EngineIcon engine="claude" size={14} />}
          {prefs.modelLabel !== "icon" && <span className="font-medium text-fg-1">Opus</span>}
          <span className="flex size-7 items-center justify-center rounded-full bg-fg-1 text-sheet">
            <ArrowUp className="size-4" />
          </span>
        </div>
        <div className="flex h-8 items-center gap-3 px-2.5 text-fg-1">
          <ShieldCheck className="size-4" />
          <span className="flex-1" />
          <span className="flex items-center gap-2">
            <ContextPicture style={prefs.contextStyle} size={14} />
            {prefs.contextPercent && `${SAMPLE_CONTEXT}%`}
          </span>
          <Ring pct={SAMPLE_LIMITS[0].pct} size={14} stroke={2} />
        </div>
      </div>
    </div>
  );
}

function ContextPicture({ style, size }: { style: UiPrefs["contextStyle"]; size: number }) {
  if (style === "bar") {
    return (
      <svg width={size} height={size} viewBox="0 0 16 16" fill="currentColor">
        <rect x="0" y="4.5" width="16" height="7" rx="3.5" opacity=".3" />
        <rect x="0" y="4.5" width="7" height="7" rx="3.5" />
      </svg>
    );
  }
  if (style === "box") {
    return (
      <svg width={size} height={size} viewBox="0 0 16 16" fill="none">
        <rect x="1.25" y="1.25" width="13.5" height="13.5" rx="3.5" stroke="currentColor" strokeWidth="1.5" />
        <rect x="3.75" y="9.25" width="8.5" height="3" rx="1" fill="currentColor" />
      </svg>
    );
  }
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="currentColor">
      {[1, 5, 9].map((y) => (
        <rect key={y} x="1" y={y} width="14" height="2.2" rx="1.1" opacity=".3" />
      ))}
      <rect x="1" y="13" width="14" height="2.2" rx="1.1" />
    </svg>
  );
}

function Ring({ pct, size, stroke }: { pct: number; size: number; stroke: number }) {
  const radius = (size - stroke) / 2;
  const length = 2 * Math.PI * radius;
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} fill="none" stroke="currentColor" strokeWidth={stroke}>
      <circle cx={size / 2} cy={size / 2} r={radius} opacity=".15" />
      <circle
        cx={size / 2}
        cy={size / 2}
        r={radius}
        strokeLinecap="round"
        strokeDasharray={`${(length * pct) / 100} ${length}`}
        transform={`rotate(-90 ${size / 2} ${size / 2})`}
      />
    </svg>
  );
}
