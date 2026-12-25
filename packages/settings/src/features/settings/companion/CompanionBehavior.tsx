import { useTranslation } from "react-i18next";
import Activity from "lucide-react/dist/esm/icons/activity";
import Eye from "lucide-react/dist/esm/icons/eye";
import Maximize2 from "lucide-react/dist/esm/icons/maximize-2";
import MessageCircleReply from "lucide-react/dist/esm/icons/message-circle-reply";
import type { CompanionSettings } from "@thock/ipc";
import { SettingsRow } from "@thock/ui/components/application/settings/settings-rows";
import { PlainButton } from "@thock/ui/components/base/buttons/plain-button";
import { kx } from "@thock/ui/kit/primitives";
import { updatePrefs } from "@thock/pet/features/companion/companion-store";
import { PrefCard, SwitchRow } from "../pref-rows";

/** A choice among two or three words, all in view. */
function Segments<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: readonly { id: T; label: string }[];
  onChange: (id: T) => void;
}) {
  return (
    <div role="group" aria-label={label} className="flex shrink-0 gap-0.5 rounded-[11px] bg-frame p-[3px]">
      {options.map((option) => (
        <PlainButton
          key={option.id}
          aria-pressed={option.id === value}
          onClick={() => {
            if (option.id !== value) onChange(option.id);
          }}
          className={kx(
            "h-[30px] rounded-[9px] px-3 text-ui transition-colors duration-(--k-dur-instant)",
            option.id === value ? "bg-selected font-medium text-fg-1" : "text-fg-2 hover:text-fg-1",
          )}
        >
          {option.label}
        </PlainButton>
      ))}
    </div>
  );
}

const WHEN = ["needed", "working", "always"] as const;
const SIZES = ["small", "medium", "large"] as const;
const MOTIONS = ["lively", "calm"] as const;

/** Behaviour tab: when it shows, what can be done from it, how it moves. */
export function CompanionBehavior({ prefs }: { prefs: CompanionSettings }) {
  const { t } = useTranslation();
  const choices = <T extends string>(name: string, ids: readonly T[]) =>
    ids.map((id) => ({ id, label: t(`companion.${name}.${id}`) }));
  return (
    <PrefCard>
      <SettingsRow
        anchor="companionWhen"
        icon={Eye}
        label={t("companion.when.title")}
        description={t(`companion.when.${prefs.when}Desc`)}
      >
        <Segments
          label={t("companion.when.title")}
          value={prefs.when}
          options={choices("when", WHEN)}
          onChange={(when) => void updatePrefs({ when })}
        />
      </SettingsRow>
      <SwitchRow
        anchor="companionAnswer"
        icon={MessageCircleReply}
        label={t("companion.answer.title")}
        description={t(prefs.answer ? "companion.answer.on" : "companion.answer.off")}
        isSelected={prefs.answer}
        onChange={(answer) => void updatePrefs({ answer })}
      />
      <SettingsRow
        anchor="companionSize"
        icon={Maximize2}
        label={t("companion.size.title")}
        description={t("companion.size.desc")}
      >
        <Segments
          label={t("companion.size.title")}
          value={prefs.size}
          options={choices("size", SIZES)}
          onChange={(size) => void updatePrefs({ size })}
        />
      </SettingsRow>
      <SettingsRow
        anchor="companionMotion"
        icon={Activity}
        label={t("companion.motion.title")}
        description={t(`companion.motion.${prefs.motion}Desc`)}
      >
        <Segments
          label={t("companion.motion.title")}
          value={prefs.motion}
          options={choices("motion", MOTIONS)}
          onChange={(motion) => void updatePrefs({ motion })}
        />
      </SettingsRow>
    </PrefCard>
  );
}
