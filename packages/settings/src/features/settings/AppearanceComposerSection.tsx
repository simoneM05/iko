import { useTranslation } from "react-i18next";
import { EngineIcon } from "@thock/ui/components/foundations/icons/engine-icon";
import { CLI_DISPLAY_NAMES } from "@thock/ui/components/foundations/icons/engine-brands";
import { setUiPref, UI_PREFS_DEFAULTS, useUiPrefs, writeUiPrefs, type UiPrefs } from "@thock/ui/kit/ui-prefs";
import { AppPreview, LimitRing } from "./AppPreview";
import { ChoiceCards, ChoiceText, PrefCard, PrefGroup, PrefPage, ResetTab, SegmentRow, SwitchRow } from "./pref-rows";
import { useAppSettings } from "./use-app-settings";

/** The figures of the pictures: made up. */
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
  // Only for the picture: what this tab changes is not in them.
  const { settings, error } = useAppSettings();
  return (
    <PrefPage error={error}>
      <AppPreview tab="appearanceComposer" settings={settings} />

      <PrefGroup title={t("prefs.look.context")}>
        <PrefCard>
          <SegmentRow
            anchor="contextStyle"
            label={t("pages.simple.look.contextStyle")}
            description={t("pages.simple.look.contextStyleDesc")}
            value={prefs.contextStyle}
            options={(["lines", "box", "bar"] as const).map((id) => ({ id, label: t(`prefs.look.contextStyle.${id}`) }))}
            onChange={(style) => setUiPref("contextStyle", style)}
          />
          <SwitchRow
            anchor="contextPercent"
            label={t("prefs.look.percent")}
            isSelected={prefs.contextPercent}
            onChange={(on) => setUiPref("contextPercent", on)}
          />
        </PrefCard>
      </PrefGroup>

      {/* Pictures, because the panel they change is not in the one above. */}
      <PrefGroup title={t("prefs.look.limits")}>
        <ChoiceCards
          anchor="limitsStyle"
          label={t("prefs.look.limits")}
          value={prefs.limitsStyle}
          className="grid-cols-2"
          cardClassName="h-[148px]"
          cards={[
            {
              value: "ring",
              content: (
                <>
                  <span aria-hidden className="relative grid size-16 place-items-center text-[15px] font-semibold">
                    <LimitRing pct={SAMPLE_LIMITS[0].pct} size={64} stroke={5} />
                    <span className="absolute">{SAMPLE_LIMITS[0].pct}%</span>
                  </span>
                  <span className="mt-auto">
                    <ChoiceText name={t("prefs.look.limitsStyle.ring")} />
                  </span>
                </>
              ),
            },
            {
              value: "numbers",
              content: (
                <>
                  <span aria-hidden className="flex w-full max-w-52 flex-col gap-1 pr-7 text-small">
                    {SAMPLE_LIMITS.map(({ engine, pct }) => (
                      <span key={engine} className="flex items-center gap-2">
                        <EngineIcon engine={engine} size={14} />
                        <span className="min-w-0 flex-1 truncate">{CLI_DISPLAY_NAMES[engine]}</span>
                        <span className="k-tnum font-semibold">{pct}%</span>
                      </span>
                    ))}
                  </span>
                  <span className="mt-auto">
                    <ChoiceText name={t("prefs.look.limitsStyle.numbers")} />
                  </span>
                </>
              ),
            },
          ]}
          onChange={(style) => setUiPref("limitsStyle", style)}
        />
      </PrefGroup>

      <PrefGroup title={t("prefs.look.modelAndHints")}>
        <PrefCard>
          <SegmentRow
            anchor="modelLabel"
            label={t("prefs.look.model")}
            value={prefs.modelLabel}
            options={(["both", "name", "icon"] as const).map((id) => ({
              id,
              label: t(`prefs.look.modelLabel.${id}`),
            }))}
            onChange={(id) => setUiPref("modelLabel", id)}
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
