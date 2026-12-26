import { useTranslation } from "react-i18next";
import type { CompanionSettings } from "@thock/ipc";
import { updatePrefs } from "@thock/pet/features/companion/companion-store";
import { ChoiceCards, ChoiceText, PrefCard, PrefGroup, SegmentRow, SwitchRow } from "../pref-rows";

const WHEN = ["needed", "working", "always"] as const;
const SIZES = ["small", "medium", "large"] as const;
const MOTIONS = ["lively", "calm"] as const;

/** When it shows, what can be done from it, how it moves. */
export function CompanionBehavior({ prefs }: { prefs: CompanionSettings }) {
  const { t } = useTranslation();
  const choices = <T extends string>(name: string, ids: readonly T[]) =>
    ids.map((id) => ({ id, label: t(`companion.${name}.${id}`) }));
  return (
    <>
      <PrefGroup title={t("companion.when.title")}>
        <ChoiceCards
          anchor="companionWhen"
          label={t("companion.when.title")}
          value={prefs.when}
          className="grid-cols-1 min-[640px]:grid-cols-3"
          cardClassName="gap-[3px] px-4 py-[15px] [&>span:first-child]:pr-7"
          cards={WHEN.map((when) => ({
            value: when,
            name: t(`companion.when.${when}`),
            line: t(`companion.when.${when}Desc`),
            content: <ChoiceText name={t(`companion.when.${when}`)} line={t(`companion.when.${when}Desc`)} />,
          }))}
          onChange={(when) => void updatePrefs({ when })}
        />
      </PrefGroup>
      <PrefGroup title={t("pages.simple.companion.behave")}>
        <PrefCard>
          <SwitchRow
            anchor="companionAnswer"
            label={t("companion.answer.title")}
            description={t("companion.answer.on")}
            isSelected={prefs.answer}
            onChange={(answer) => void updatePrefs({ answer })}
          />
          <SegmentRow
            anchor="companionMotion"
            label={t("companion.motion.title")}
            description={t("pages.simple.companion.motionDesc")}
            value={prefs.motion}
            options={choices("motion", MOTIONS)}
            onChange={(motion) => void updatePrefs({ motion })}
          />
          <SegmentRow
            anchor="companionSize"
            label={t("companion.size.title")}
            description={t("companion.size.desc")}
            value={prefs.size}
            options={choices("size", SIZES)}
            onChange={(size) => void updatePrefs({ size })}
          />
        </PrefCard>
      </PrefGroup>
    </>
  );
}
