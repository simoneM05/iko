import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { CompanionSettings } from "@thock/ipc";
import { isWeb } from "@thock/ipc/platform";
import { LocalOnlyNotice } from "@thock/ui/components/application/settings/local-only-notice";
import { HeaderActions } from "@thock/ui/components/application/settings/page-kit";
import { Switch } from "@thock/ui/components/base/switch/switch";
import { loadCompanions, updatePrefs, useCompanions } from "@thock/pet/features/companion/companion-store";
import { designOf } from "@thock/pet/features/companion/models";
import type { CompanionState } from "@thock/pet/features/companion/physics";
import { CompanionBehavior } from "./companion/CompanionBehavior";
import { CompanionStage, CompanionStates } from "./companion/CompanionStage";
import { PrefPage } from "./pref-rows";

/** The desktop companion: which one, and how it behaves. */
export function CompanionSection() {
  const { t } = useTranslation();
  if (isWeb) return <LocalOnlyNotice message={t("companion.localOnly")} />;
  return <Companions />;
}

/** Whether the real one would be on the desktop in this state. */
export function hiddenIn(when: CompanionSettings["when"], state: CompanionState): boolean {
  if (when === "always") return false;
  return state === "resting" || (when === "needed" && state === "working");
}

function Companions() {
  const { t } = useTranslation();
  const { loaded, prefs, error } = useCompanions();
  const [state, setState] = useState<CompanionState>("working");
  useEffect(() => void loadCompanions(), []);

  if (!loaded) return <PrefPage error={error}>{null}</PrefPage>;

  return (
    <PrefPage error={error}>
      <HeaderActions>
        <Switch
          aria-label={t("companion.enable")}
          isSelected={prefs.enabled}
          onChange={(next) => void updatePrefs({ enabled: next })}
        />
      </HeaderActions>
      <div className="flex flex-col gap-2.5">
        <CompanionStage
          design={designOf(prefs.selected)}
          prefs={prefs}
          state={state}
          hidden={prefs.enabled && hiddenIn(prefs.when, state)}
          onState={setState}
        />
        <CompanionStates state={state} hidden={(name) => hiddenIn(prefs.when, name)} onState={setState} />
      </div>
      <CompanionBehavior prefs={prefs} />
    </PrefPage>
  );
}
