"use client";

import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Slider, SliderThumb, SliderTrack } from "@thock/ui/shadcn/slider";
import { AnimatePresence, m } from "motion/react";
import { FlameOverlay } from "./effort-flame";
import { EFFORT_LABEL_KEYS, EFFORT_LEVELS, type EffortLevel } from "./effort-levels";

/** Fresh random impulse per tick each time the engine ignites: blown left by
 *  the exhaust with random lift, tumble and stagger, like debris. */
export function useBlastImpulses(isMax: boolean) {
  return useMemo(
    () =>
      EFFORT_LEVELS.map(() => ({
        x: -(70 + Math.random() * 130),
        y: (Math.random() - 0.5) * 70,
        rotate: (Math.random() - 0.5) * 720,
        delay: Math.random() * 0.3,
      })),
    [isMax],
  );
}

/** The tick row on the effort track: one tick per stop, fading past the
 *  current value; at max they blast off like exhaust debris. */
export function EffortTicks({
  index,
  isMax,
  blast,
}: {
  index: number;
  isMax: boolean;
  blast: { x: number; y: number; rotate: number; delay: number }[];
}) {
  return (
    <div className="absolute inset-x-[9px] top-[7px] flex h-[13px] items-center justify-between">
      {EFFORT_LEVELS.map((level, i) => (
        <m.span
          key={level}
          aria-hidden
          animate={
            isMax
              ? {
                  x: blast[i].x,
                  y: blast[i].y,
                  rotate: blast[i].rotate,
                  opacity: 0,
                }
              : { x: 0, y: 0, rotate: 0, opacity: i > index ? 0.3 : 1 }
          }
          transition={
            isMax
              ? { duration: 1.6, ease: [0.22, 0.5, 0.5, 1], delay: blast[i].delay }
              : { duration: 0.3, ease: "easeOut" }
          }
          className="h-full w-[3px] rounded-[2px] bg-foreground-icon-tertiary"
        />
      ))}
    </div>
  );
}

/**
 * Effort slider (Board UI Figma node 4037:4885, six stops here): 27px
 * neutral track with a tick per stop, a light fill up to the 21×27 bordered
 * thumb. Built on Radix' Slider (shadcn/ui's base) for drag + keyboard support.
 *
 * The thumb travels edge to edge: its center moves from 10.5px to
 * (width − 10.5)px, and the tick row is inset to match, so ticks sit on the
 * stops at any rendered width. At max the ticks blast off like exhaust
 * debris and the flame shader washes over the track.
 */
export function EffortSlider({
  value,
  onChange,
}: {
  value: EffortLevel;
  onChange: (level: EffortLevel) => void;
}) {
  const { t } = useTranslation();
  const index = Math.max(0, EFFORT_LEVELS.indexOf(value));
  const isMax = index === EFFORT_LEVELS.length - 1;
  const blast = useBlastImpulses(isMax);
  // Thumb center sits at `fraction` of the 21px-inset rail, so its right
  // edge is at fraction × (track − 21px) + 21px — in calc() so the fill
  // lands flush against the thumb at any rendered width.
  const fraction = index / (EFFORT_LEVELS.length - 1);

  return (
    <Slider
      min={0}
      max={EFFORT_LEVELS.length - 1}
      step={1}
      value={[index]}
      onValueChange={([v]) => onChange(EFFORT_LEVELS[v] ?? "medium")}
    >
      <SliderTrack className="h-[27px] rounded-lg bg-background-secondary-default">
        {/* Fill up to the thumb's right edge. */}
        <div
          className="absolute inset-y-0 left-0 rounded-lg bg-background-tertiary-hover transition-[width] duration-150 ease-out"
          style={{ width: `calc(${fraction} * (100% - 21px) + 21px)` }}
        />
        <EffortTicks index={index} isMax={isMax} blast={blast} />
        {/* Above the ticks so the flame washes over the step dividers. */}
        <AnimatePresence>{isMax && <FlameOverlay />}</AnimatePresence>
      </SliderTrack>
      {/* Radix keeps the thumb inside the track, flush with both edges. */}
      <SliderThumb
        aria-label={t("chat.effort")}
        aria-valuetext={t(EFFORT_LABEL_KEYS[EFFORT_LEVELS[index]])}
        className="h-[27px] w-[21px] rounded-[7px]"
      />
    </Slider>
  );
}
