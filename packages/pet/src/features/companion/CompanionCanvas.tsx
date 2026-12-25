import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import type { Design } from "./expand";
import { drawPiece, drawPortrait } from "./painter";
import { CompanionPlayer, type PlayerHooks, type PlayerOptions } from "./player";
import type { ModelId, Slot } from "./models";

/** Follows `prefers-reduced-motion` while mounted. */
export function useReducedMotion(): boolean {
  const query = "(prefers-reduced-motion: reduce)";
  const [reduced, setReduced] = useState(() => window.matchMedia?.(query).matches ?? false);
  useEffect(() => {
    const media = window.matchMedia?.(query);
    if (!media) return;
    const update = () => setReduced(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  return reduced;
}

type CompanionCanvasProps = Omit<PlayerOptions, "still"> &
  PlayerHooks & {
    label: string;
    className?: string;
    style?: CSSProperties;
    /** Receives the player, for what React does not drive (the window drag). */
    onPlayer?: (player: CompanionPlayer | null) => void;
  };

/** A living companion. Everything stops when it is not `visible` or unmounts. */
export function CompanionCanvas({
  design,
  state,
  lively,
  visible,
  scale,
  label,
  className,
  style,
  onPlayer,
  ...hooks
}: CompanionCanvasProps) {
  const still = useReducedMotion();
  const canvas = useRef<HTMLCanvasElement>(null);
  const player = useRef<CompanionPlayer | null>(null);
  const options: PlayerOptions = { design, state, lively, visible, scale, still };
  const latest = useRef({ options, hooks, onPlayer });
  latest.current = { options, hooks, onPlayer };

  useLayoutEffect(() => {
    if (!canvas.current) return;
    // The hooks are read when they are called: a new closure needs no new player.
    const own = latest.current.hooks;
    const created = new CompanionPlayer(canvas.current, latest.current.options, {
      ...(own.onCarry && { onCarry: () => latest.current.hooks.onCarry?.() }),
      onPress: () => latest.current.hooks.onPress?.(),
      onPlace: (place) => latest.current.hooks.onPlace?.(place),
    });
    player.current = created;
    latest.current.onPlayer?.(created);
    return () => {
      latest.current.onPlayer?.(null);
      created.destroy();
      player.current = null;
    };
  }, []);
  useLayoutEffect(() => {
    player.current?.update({ design, state, lively, visible, scale, still });
  }, [design, state, lively, visible, scale, still]);

  return <canvas ref={canvas} role="img" aria-label={label} className={className} style={{ touchAction: "none", ...style }} />;
}

/** A still picture of a companion, for lists. */
export function CompanionPortrait({ design, className }: { design: Design; className?: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const context = canvas.current?.getContext("2d");
    if (context) drawPortrait(context, design, 232, 176);
  }, [design]);
  return <canvas ref={canvas} width={232} height={176} aria-hidden className={className} />;
}

/** One piece of the catalogue, for the tiles of the panel. */
export function CompanionPiece({
  slot,
  model,
  design,
  className,
}: {
  slot: Slot;
  model: ModelId;
  design: Design;
  className?: string;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const { palette } = design;
  useLayoutEffect(() => {
    const element = canvas.current;
    const context = element?.getContext("2d");
    if (element && context) drawPiece(context, slot, model, design, 96, getComputedStyle(element).color);
    // A piece only depends on the colours, not on the rest of the companion.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slot, model, palette.body, palette.dark, palette.light, palette.glow]);
  return <canvas ref={canvas} width={96} height={96} aria-hidden className={className} />;
}
