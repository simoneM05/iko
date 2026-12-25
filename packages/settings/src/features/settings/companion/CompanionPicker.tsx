import { useTranslation } from "react-i18next";
import { PlainButton } from "@thock/ui/components/base/buttons/plain-button";
import { kx } from "@thock/ui/kit/primitives";
import { CompanionPortrait } from "@thock/pet/features/companion/CompanionCanvas";
import { updatePrefs } from "@thock/pet/features/companion/companion-store";
import { companionId, designOf, MODEL_IDS, TINT_IDS, type Design } from "@thock/pet/features/companion/models";

/** Which companion, and in which colour. Three of one, four of the other. */
export function CompanionPicker({ design }: { design: Design }) {
  const { t } = useTranslation();
  const choose = (id: string) => {
    if (id !== design.id) void updatePrefs({ selected: id });
  };
  return (
    <div className="flex flex-col gap-3.5">
      <div role="group" aria-label={t("companion.models.title")} className="grid grid-cols-3 gap-2.5">
        {MODEL_IDS.map((model) => {
          const id = companionId(model, design.tint);
          const on = model === design.model;
          return (
            <PlainButton
              key={model}
              aria-pressed={on}
              onClick={() => choose(id)}
              className={kx(
                "flex flex-col items-center gap-1 rounded-2xl bg-raised pt-2 pb-3 text-ui transition-colors duration-(--k-dur-instant)",
                on ? "font-medium text-fg-1 ring-2 ring-fg-1" : "text-fg-2 ring-1 ring-line hover:text-fg-1 hover:ring-line-strong",
              )}
            >
              <CompanionPortrait design={designOf(id)} className="h-[105px] w-[140px]" />
              {t(`companion.models.${model}`)}
            </PlainButton>
          );
        })}
      </div>
      <div role="group" aria-label={t("companion.tints.title")} className="flex justify-center gap-3.5">
        {TINT_IDS.map((tint) => {
          const id = companionId(design.model, tint);
          const { palette, model } = designOf(id);
          const color = model === "visor" ? palette.glow : palette.body;
          const name = t(`companion.tints.${tint}`);
          return (
            <PlainButton
              key={tint}
              aria-label={name}
              title={name}
              aria-pressed={tint === design.tint}
              onClick={() => choose(id)}
              style={{ background: `radial-gradient(circle at 34% 28%, #fff, ${color} 46%, ${palette.dark} 130%)` }}
              className={kx(
                "size-7 rounded-full ring-offset-2 ring-offset-sheet",
                tint === design.tint ? "ring-2 ring-fg-1" : "ring-1 ring-line hover:ring-line-strong",
              )}
            />
          );
        })}
      </div>
    </div>
  );
}
