import { useRef } from "react";
import { useTranslation } from "react-i18next";
import type { CompanionSettings } from "@thock/ipc";
import { PlainButton } from "@thock/ui/components/base/buttons/plain-button";
import { kx } from "@thock/ui/kit/primitives";
import { CompanionCanvas } from "@thock/pet/features/companion/CompanionCanvas";
import { CompanionCard } from "@thock/pet/features/companion/CompanionCard";
import type { Design } from "@thock/pet/features/companion/models";
import { stageOf } from "@thock/pet/features/companion/overlay-layout";
import type { OverlayCard } from "@thock/pet/features/companion/overlay-view";
import type { CompanionState } from "@thock/pet/features/companion/physics";
import type { PlayerHooks } from "@thock/pet/features/companion/player";

const STATES: readonly CompanionState[] = ["working", "asking", "done", "error", "resting"];

/** Made-up chat for the preview, drawn by the same card as on the desktop. */
function useSampleCard(state: CompanionState, answer: boolean): OverlayCard | null {
  const { t } = useTranslation();
  if (state === "resting") return null;
  const asks = state === "asking" && answer;
  return {
    chat: "",
    title: t("companion.sample.title"),
    line: t(`companion.sample.${state}`),
    more: null,
    ask: asks
      ? {
          id: "sample",
          text: "Bash: npm test",
          decisions: ["allow", "always", "deny"],
          labels: {
            allow: t("companion.card.allow"),
            always: t("companion.card.always"),
            deny: t("companion.card.deny"),
          },
        }
      : null,
  };
}

/** A bit of desktop, always dark, with the companion living on it. */
export function CompanionStage({
  design,
  prefs,
  state,
  note,
  onState,
  className,
}: {
  design: Design;
  prefs: CompanionSettings;
  state: CompanionState;
  /** Said instead of showing it: it would not be visible now. */
  note: string | null;
  onState: (state: CompanionState) => void;
  className: string;
}) {
  const { t } = useTranslation();
  const card = useSampleCard(state, prefs.answer);
  const cardRef = useRef<HTMLDivElement>(null);
  const { scale, cardOffset } = stageOf(prefs.size);

  // The card follows the body on every picture: straight to the element, not
  // through React.
  const place: PlayerHooks["onPlace"] = ({ x, feet, head, width, height }) => {
    const box = cardRef.current;
    if (!box) return;
    const { offsetWidth: w, offsetHeight: h } = box;
    const within = (v: number, max: number) => Math.max(12, Math.min(max - 12, v));
    const right = x + cardOffset;
    const left = right + w < width - 12 ? right : x - cardOffset - w;
    const top = (feet + head) / 2 - h / 2;
    box.style.transform = `translate(${Math.max(8, left)}px, ${within(top, height - h)}px)`;
    box.style.opacity = "1";
  };

  return (
    <div
      className={kx("relative overflow-hidden rounded-[18px] border border-line", className)}
      style={{ background: "radial-gradient(70% 90% at 50% 100%, #2b3040, transparent 75%), #14161b" }}
    >
      <div aria-hidden className="absolute inset-x-[8%] top-[9%] h-[64%] overflow-hidden rounded-[14px] border border-white/5 bg-[#1b1e25]">
        <div className="flex h-9 items-center gap-[7px] bg-[#22262e] px-3.5">
          {[0, 1, 2].map((dot) => (
            <span key={dot} className="size-[9px] rounded-full bg-white/15" />
          ))}
        </div>
        <div className="flex flex-col gap-[15px] px-10 pt-7">
          {["h-4 w-2/5", "h-2.5 w-full", "h-2.5 w-11/12", "h-2.5 w-3/4"].map((line) => (
            <span key={line} className={kx("rounded-full bg-white/5", line)} />
          ))}
        </div>
      </div>
      <CompanionCanvas
        design={design}
        state={state}
        lively={prefs.motion === "lively"}
        visible={note === null}
        scale={scale}
        label={`${t(`companion.models.${design.model}`)}: ${t(`companion.states.${state}`)}`}
        className="absolute inset-0 size-full"
        onPlace={place}
      />
      {note !== null ? (
        <p className="absolute inset-0 grid place-items-center text-ui text-white/80">{note}</p>
      ) : (
        card && (
          <CompanionCard
            key={state}
            boxRef={cardRef}
            card={card}
            // Shown by `place`, once it knows where the body is.
            style={{ left: 0, top: 0, opacity: 0 }}
            onOpen={() => {}}
            onAnswer={(_, decision) => onState(decision === "deny" ? "resting" : "working")}
          />
        )
      )}
    </div>
  );
}

/** Under the stage: try its states. */
export function CompanionStates({ state, onState }: { state: CompanionState; onState: (state: CompanionState) => void }) {
  const { t } = useTranslation();
  return (
    <div role="group" aria-label={t("companion.tryStates")} className="flex flex-wrap justify-center gap-1">
      {STATES.map((name) => (
        <PlainButton
          key={name}
          aria-pressed={state === name}
          onClick={() => onState(name)}
          className={kx(
            "h-[34px] rounded-full px-3.5 text-ui transition-colors duration-(--k-dur-instant)",
            state === name ? "bg-selected font-medium text-fg-1" : "text-fg-2 hover:text-fg-1",
          )}
        >
          {t(`companion.states.${name}`)}
        </PlainButton>
      ))}
    </div>
  );
}
