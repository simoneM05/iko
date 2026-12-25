import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { CompanionSettings } from "@thock/ipc";
import { isWeb } from "@thock/ipc/platform";
import { LocalOnlyNotice } from "@thock/ui/components/application/settings/local-only-notice";
import { useSettingsAnchorFlash } from "@thock/ui/components/application/settings/settings-rows";
import { Switch } from "@thock/ui/components/base/switch/switch";
import { kx } from "@thock/ui/kit/primitives";
import {
  editCompanion,
  entriesOf,
  entryOf,
  flushCompanions,
  loadCompanions,
  updatePrefs,
  useCompanions,
} from "@thock/pet/features/companion/companion-store";
import type { Companion } from "@thock/pet/features/companion/format";
import type { CompanionState } from "@thock/pet/features/companion/physics";
import { SettingsTabs } from "../../components/application/settings/settings-tabs";
import { CompanionBehavior } from "./companion/CompanionBehavior";
import { CompanionGallery } from "./companion/CompanionGallery";
import { CompanionPanel } from "./companion/CompanionPanel";
import { CompanionStage, CompanionStageBar } from "./companion/CompanionStage";
import { PrefPage } from "./pref-rows";

type Tab = "choose" | "customize" | "behavior";
const TABS: readonly Tab[] = ["choose", "customize", "behavior"];

/** The desktop companion: which one, how it looks, how it behaves. */
export function CompanionSection() {
  const { t } = useTranslation();
  if (isWeb) return <LocalOnlyNotice message={t("companion.localOnly")} />;
  return <Companions />;
}

/** Whether the real one would be on the desktop in this state. */
function hiddenNow(prefs: CompanionSettings, state: CompanionState): boolean {
  if (prefs.when === "always") return false;
  return state === "resting" || (prefs.when === "needed" && state === "working");
}

function Companions() {
  const { t } = useTranslation();
  const current = useCompanions();
  const { loaded, prefs, error } = current;
  const [tab, setTab] = useState<Tab>("choose");
  const [state, setState] = useState<CompanionState>("working");
  useEffect(() => void loadCompanions(), []);
  // The last change of a slider must not wait for a page that is gone.
  useEffect(() => {
    window.addEventListener("pagehide", flushCompanions);
    return () => {
      window.removeEventListener("pagehide", flushCompanions);
      flushCompanions();
    };
  }, []);

  if (!loaded) return <PrefPage error={error}>{null}</PrefPage>;

  const selected = entryOf(current, prefs.selected);
  const onEdit = (companion: Companion) => editCompanion(selected.id, companion);
  // Off, it can still be looked at and changed; here its visibility is the point.
  const note =
    tab !== "behavior" ? null : !prefs.enabled ? t("companion.isOff") : hiddenNow(prefs, state) ? t("companion.notNow") : null;
  const stage = (className: string) => (
    <CompanionStage
      entry={selected}
      prefs={prefs}
      state={state}
      cardAbove={tab === "customize"}
      note={note}
      onState={setState}
      className={className}
    />
  );
  const bar = <CompanionStageBar companion={selected.companion} state={state} onState={setState} onEdit={onEdit} />;

  return (
    <PrefPage error={error}>
      <div className="@container flex w-full flex-col gap-4">
        <EnabledRow enabled={prefs.enabled} />
        <SettingsTabs
          label={t("prefs.menu.companion")}
          selected={tab}
          onSelect={(key) => setTab(key as Tab)}
          tabs={TABS.map((key) => ({
            key,
            label: t(`companion.tabs.${key}`),
            ...(key === "behavior" && { anchor: "companionBehavior" }),
          }))}
        />
        {tab === "customize" ? (
          <div className="grid items-start gap-4 @min-[620px]:grid-cols-[minmax(0,1fr)_352px]">
            <div className="flex min-w-0 flex-col gap-4">
              {stage("h-80 @min-[620px]:h-[560px]")}
              {bar}
            </div>
            <CompanionPanel key={selected.id} entry={selected} onEdit={onEdit} className="h-[560px]" />
          </div>
        ) : (
          <>
            {stage(tab === "choose" ? "h-[340px]" : "h-[290px]")}
            {bar}
            {tab === "choose" ? (
              <CompanionGallery entries={entriesOf(current)} selected={selected} onCustomize={() => setTab("customize")} />
            ) : (
              <CompanionBehavior prefs={prefs} />
            )}
          </>
        )}
      </div>
    </PrefPage>
  );
}

function EnabledRow({ enabled }: { enabled: boolean }) {
  const { t } = useTranslation();
  const flashing = useSettingsAnchorFlash("companionEnabled");
  return (
    <div
      data-setting-anchor="companionEnabled"
      className={kx("flex items-center gap-3 rounded-lg", flashing && "ring-2 ring-border-focus-ring")}
    >
      <p className="min-w-0 flex-1 text-ui text-fg-2">{t("companion.description")}</p>
      <span aria-hidden className="text-ui text-fg-2">
        {t(enabled ? "companion.on" : "companion.off")}
      </span>
      <Switch
        aria-label={t("companion.enable")}
        isSelected={enabled}
        onChange={(next) => void updatePrefs({ enabled: next })}
      />
    </div>
  );
}
