import { useTranslation } from "react-i18next";
import { RadioGroup, RadioGroupOption } from "@thock/ui/shadcn/radio-group";
import { cn } from "@thock/ui/shadcn/utils";
import { CompanionPortrait } from "@thock/pet/features/companion/CompanionCanvas";
import { updatePrefs } from "@thock/pet/features/companion/companion-store";
import { companionId, designOf, MODEL_IDS, TINT_IDS, type Design } from "@thock/pet/features/companion/models";

/** Which companion, and in which colour, at the foot of the stage. Always on
 *  dark, like the stage. */
export function CompanionPicker({ design }: { design: Design }) {
  const { t } = useTranslation();
  const choose = (id: string) => {
    if (id !== design.id) void updatePrefs({ selected: id });
  };
  return (
    <div className="absolute inset-x-3 bottom-3 flex items-center justify-between gap-3">
      <RadioGroup
        aria-label={t("companion.models.title")}
        orientation="horizontal"
        value={design.model}
        onValueChange={(model) => choose(companionId(model as Design["model"], design.tint))}
        className="flex gap-1 rounded-2xl bg-white/7 p-1"
      >
        {MODEL_IDS.map((model) => {
          const name = t(`companion.models.${model}`);
          return (
            <RadioGroupOption
              key={model}
              value={model}
              aria-label={name}
              title={name}
              className={cn(
                "flex h-12 cursor-pointer items-center gap-1.5 rounded-xl text-ui font-medium transition-colors duration-150 focus-visible:ring-white/70 sm:pr-3.5 sm:pl-1.5",
                model === design.model ? "bg-white/14 text-white" : "text-[#b6bcc8] hover:text-white",
              )}
            >
              <CompanionPortrait design={designOf(companionId(model, design.tint))} className="h-[39px] w-[52px]" />
              <span className="max-sm:hidden">{name}</span>
            </RadioGroupOption>
          );
        })}
      </RadioGroup>
      <RadioGroup
        aria-label={t("companion.tints.title")}
        orientation="horizontal"
        value={design.tint}
        onValueChange={(tint) => choose(companionId(design.model, tint as Design["tint"]))}
        className="flex shrink-0 gap-2.5 pr-1.5"
      >
        {TINT_IDS.map((tint) => {
          const { palette, model } = designOf(companionId(design.model, tint));
          const name = t(`companion.tints.${tint}`);
          return (
            <RadioGroupOption
              key={tint}
              value={tint}
              aria-label={name}
              title={name}
              style={{ background: model === "visor" ? palette.glow : palette.body }}
              className={cn(
                "size-5 cursor-pointer rounded-full transition-shadow duration-150 focus-visible:ring-white/70 sm:size-7",
                tint === design.tint ? "shadow-[0_0_0_2px_#1d2029,0_0_0_4px_#fff]" : "hover:shadow-[0_0_0_2px_#1d2029,0_0_0_4px_#ffffff66]",
              )}
            />
          );
        })}
      </RadioGroup>
    </div>
  );
}
