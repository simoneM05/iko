import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { CompanionSettings } from "@thock/ipc";
import { isWeb } from "@thock/ipc/platform";
import { LocalOnlyNotice } from "@thock/ui/components/application/settings/local-only-notice";
import { useSettingsAnchorFlash } from "@thock/ui/components/application/settings/settings-rows";
import { Switch } from "@thock/ui/components/base/switch/switch";
import { kx } from "@thock/ui/kit/primitives";
import { loadCompanions, updatePrefs, useCompanions } from "@thock/pet/features/companion/companion-store";
import { designOf } from "@thock/pet/features/companion/models";
import type { CompanionState } from "@thock/pet/features/companion/physics";
import { CompanionBehavior } from "./companion/CompanionBehavior";
import { CompanionPicker } from "./companion/CompanionPicker";
import { CompanionStage, CompanionStates } from "./companion/CompanionStage";
import { PrefPage } from "./pref-rows";

/** The desktop companion: which one, and how it behaves. */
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
  const { loaded, prefs, error } = useCompanions();
  const [state, setState] = useState<CompanionState>("working");
  useEffect(() => void loadCompanions(), []);

  if (!loaded) return <PrefPage error={error}>{null}</PrefPage>;

  const design = designOf(prefs.selected);
  const note = prefs.enabled && hiddenNow(prefs, state) ? t("companion.notNow") : null;
  return (
    <PrefPage error={error}>
      <div className="flex w-full flex-col gap-4">
        <EnabledRow enabled={prefs.enabled} />
        <CompanionStage design={design} prefs={prefs} state={state} note={note} onState={setState} className="h-[320px]" />
        <CompanionStates state={state} onState={setState} />
        <CompanionPicker design={design} />
        <CompanionBehavior prefs={prefs} />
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
