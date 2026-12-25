"use client";

import type { KeyboardEvent, PointerEvent } from "react";
import { useTranslation } from "react-i18next";
import { cx } from "@thock/ui/utils/cx";
import { EFFORT_LABEL_KEYS, effortIndex, type EffortLevel } from "./effort-levels";

/** Marks on the whole ruler, about: the levels share them out evenly. */
const RULER_MARKS = 35;

/**
 * The effort as a ruler: a tall mark per level, small ones between, filled up
 * to the current level. Click, drag or arrow keys; it snaps to the levels
 * given, whatever their number (two at least).
 */
export function EffortSlider({ levels, value, onChange }: {
  levels: readonly EffortLevel[];
  value: EffortLevel;
  onChange: (level: EffortLevel) => void;
}) {
  const { t } = useTranslation();
  const last = levels.length - 1;
  const index = effortIndex(levels, value);
  const step = Math.max(1, Math.round(RULER_MARKS / Math.max(1, last)));

  const go = (next: number) => {
    const clamped = Math.max(0, Math.min(last, next));
    if (clamped !== index) onChange(levels[clamped]);
  };
  const goToPointer = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    if (box.width <= 4) return;
    // 2px of padding on each side: the first and last marks sit inside it.
    go(Math.round(((event.clientX - box.left - 2) / (box.width - 4)) * last));
  };
  const onKeyDown = (event: KeyboardEvent) => {
    const moves: Record<string, number | undefined> = {
      ArrowRight: index + 1,
      ArrowUp: index + 1,
      ArrowLeft: index - 1,
      ArrowDown: index - 1,
      Home: 0,
      End: last,
    };
    const next = moves[event.key];
    if (next === undefined) return;
    event.preventDefault();
    go(next);
  };

  return (
    <div
      data-autofocus
      role="slider"
      tabIndex={0}
      aria-label={t("chat.effort")}
      aria-valuemin={1}
      aria-valuemax={levels.length}
      aria-valuenow={index + 1}
      aria-valuetext={t(EFFORT_LABEL_KEYS[levels[index]])}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.currentTarget.setPointerCapture?.(event.pointerId);
        goToPointer(event);
      }}
      onPointerMove={(event) => {
        if (event.buttons & 1) goToPointer(event);
      }}
      onKeyDown={onKeyDown}
      className="flex h-10 cursor-pointer touch-none items-center justify-between rounded-md px-0.5 outline-none select-none focus-visible:ring-2 focus-visible:ring-ring/60"
    >
      {Array.from({ length: last * step + 1 }, (_, mark) => {
        const now = mark === index * step;
        const filled = mark <= index * step;
        const level = mark % step === 0;
        return (
          <span
            key={mark}
            aria-hidden
            data-mark={now ? "now" : level ? "level" : undefined}
            className={cx(
              "block rounded-full bg-current transition-[height,opacity] duration-(--k-dur-base)",
              now
                ? "-mx-[0.5px] h-[26px] w-[3px]"
                : cx("w-0.5", level ? "h-4" : "h-2.5", filled ? "opacity-85" : level ? "opacity-35" : "opacity-20"),
            )}
          />
        );
      })}
    </div>
  );
}
