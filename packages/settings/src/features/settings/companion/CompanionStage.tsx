import { useEffect, useRef, useState, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import type { CompanionSettings } from "@thock/ipc";
import EyeOff from "@thock/ui/icons/eye-off";
import { useSettingsAnchorFlash } from "@thock/ui/components/application/settings/settings-rows";
import { RadioGroup, RadioGroupOption } from "@thock/ui/shadcn/radio-group";
import { cn } from "@thock/ui/shadcn/utils";
import { CompanionCanvas } from "@thock/pet/features/companion/CompanionCanvas";
import { CompanionCard } from "@thock/pet/features/companion/CompanionCard";
import type { Design } from "@thock/pet/features/companion/models";
import { stageOf } from "@thock/pet/features/companion/overlay-layout";
import type { OverlayCard } from "@thock/pet/features/companion/overlay-view";
import type { CompanionState } from "@thock/pet/features/companion/physics";
import type { CompanionPlayer, PlayerHooks } from "@thock/pet/features/companion/player";
import { CompanionPicker } from "./CompanionPicker";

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

/** Whether the element is on screen and the window is in view. */
function useInSight(ref: RefObject<HTMLElement>): boolean {
  const [inSight, setInSight] = useState(true);
  useEffect(() => {
    if (!ref.current) return;
    let onScreen = true;
    const update = () => setInSight(onScreen && document.visibilityState !== "hidden");
    const watcher =
      typeof IntersectionObserver === "undefined"
        ? null
        : new IntersectionObserver((entries) => {
            onScreen = entries.at(-1)?.isIntersecting ?? onScreen;
            update();
          });
    watcher?.observe(ref.current);
    document.addEventListener("visibilitychange", update);
    update();
    return () => {
      watcher?.disconnect();
      document.removeEventListener("visibilitychange", update);
    };
  }, [ref]);
  return inSight;
}

/** A bit of desktop, always dark, with the companion living on it and its look
 *  to choose at the foot. Out of sight it holds still: no frames, no timers. */
export function CompanionStage({
  design,
  prefs,
  state,
  hidden,
  onState,
}: {
  design: Design;
  prefs: CompanionSettings;
  state: CompanionState;
  /** It would not be on the desktop now: said instead of showing it. */
  hidden: boolean;
  onState: (state: CompanionState) => void;
}) {
  const { t } = useTranslation();
  const flashing = useSettingsAnchorFlash("companionEnabled");
  const card = useSampleCard(state, prefs.answer);
  const stageRef = useRef<HTMLDivElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const player = useRef<CompanionPlayer | null>(null);
  const inSight = useInSight(stageRef);
  const { scale, cardOffset } = stageOf(prefs.size);

  // A small hop when its look changes, not when the page opens.
  const shownDesign = useRef(design.id);
  useEffect(() => {
    if (shownDesign.current === design.id) return;
    shownDesign.current = design.id;
    player.current?.hop();
  }, [design.id]);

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
      ref={stageRef}
      data-setting-anchor="companionEnabled"
      className={cn("relative h-[380px] overflow-hidden rounded-[18px] text-white", flashing && "ring-2 ring-border-focus-ring")}
      style={{ background: "radial-gradient(70% 90% at 50% 100%, #2b3040, transparent 75%), #14161b" }}
    >
      {!prefs.enabled && (
        <p className="absolute inset-x-0 top-5 z-10 px-4 text-center text-small text-[#b6bcc8]">{t("pages.simple.companion.off")}</p>
      )}
      <CompanionCanvas
        design={design}
        state={state}
        lively={prefs.motion === "lively"}
        visible={!hidden && inSight}
        scale={scale}
        label={`${t(`companion.models.${design.model}`)}: ${t(`companion.states.${state}`)}`}
        className="absolute inset-x-0 top-0 h-[calc(100%-64px)] w-full"
        onPlace={place}
        onPlayer={(next) => {
          player.current = next;
        }}
      />
      {hidden ? (
        <p role="status" className="absolute inset-x-0 top-0 bottom-16 grid place-items-center text-ui text-[#b6bcc8]">
          {t("companion.notNow")}
        </p>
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
      <CompanionPicker design={design} />
    </div>
  );
}

/** Under the stage: try its states. The ones in which it would not be on the
 *  desktop carry a struck eye, over the corner so that it moves nothing. */
export function CompanionStates({
  state,
  hidden,
  onState,
}: {
  state: CompanionState;
  hidden: (state: CompanionState) => boolean;
  onState: (state: CompanionState) => void;
}) {
  const { t } = useTranslation();
  return (
    <RadioGroup
      aria-label={t("companion.tryStates")}
      orientation="horizontal"
      value={state}
      onValueChange={(next) => onState(next as CompanionState)}
      className="flex flex-wrap justify-center gap-1"
    >
      {STATES.map((name) => (
        <RadioGroupOption
          key={name}
          value={name}
          aria-label={t(`companion.states.${name}`)}
          title={hidden(name) ? t("companion.notNow") : undefined}
          className={cn(
            "relative h-[34px] cursor-pointer rounded-full px-4 text-ui font-medium transition-colors duration-150",
            state === name ? "bg-foreground/8 text-foreground" : "text-muted-foreground hover:text-foreground",
            hidden(name) && "opacity-55",
          )}
        >
          {t(`companion.states.${name}`)}
          {hidden(name) && <EyeOff className="absolute top-1 right-0.5 size-3" aria-hidden />}
        </RadioGroupOption>
      ))}
    </RadioGroup>
  );
}
