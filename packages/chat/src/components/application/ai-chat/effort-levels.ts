export type EffortLevel = "low" | "medium" | "high" | "xhigh" | "max" | "ultra";

/** Every effort level, from the lightest (Codex Astra catalog order). */
export const EFFORT_LEVELS: readonly EffortLevel[] = [
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
  "ultra",
];

/** Shown while nothing was chosen yet. */
export const DEFAULT_EFFORT: EffortLevel = "medium";

/** i18n label key per effort level. */
export const EFFORT_LABEL_KEYS: Record<EffortLevel, string> = {
  low: "chat.effortLow",
  medium: "chat.effortMedium",
  high: "chat.effortHigh",
  xhigh: "chat.effortXhigh",
  max: "chat.effortMax",
  ultra: "chat.effortUltra",
};

const UP_TO_MAX = EFFORT_LEVELS.filter((level) => level !== "ultra");
const NONE: readonly EffortLevel[] = [];

/**
 * The levels that change something for this engine and model; empty when there
 * is nothing to choose. Mirrors what the engine adapters do with the value:
 * - MiniMax only knows thinking on or off, whatever the level;
 * - the local engine sends no level to its models;
 * - Antigravity ignores it when the model id already names one
 *   (`gemini-3.8-flash-high`);
 * - Qoder and CodeBuddy stop at "max" ("ultra" would be sent as "max").
 */
export function effortLevels(engine: string, model: string): readonly EffortLevel[] {
  if (engine === "minimax" || engine === "local") return NONE;
  if (engine === "agy" && /-(low|medium|high|xhigh|max)$/i.test(model)) return NONE;
  if (engine === "qoder" || engine === "qoder-cn" || engine === "codebuddy") return UP_TO_MAX;
  return EFFORT_LEVELS;
}

/** Where a level sits among those offered: itself, or the closest one below. */
export function effortIndex(levels: readonly EffortLevel[], value: EffortLevel): number {
  const rank = EFFORT_LEVELS.indexOf(value);
  let index = 0;
  levels.forEach((level, i) => {
    if (EFFORT_LEVELS.indexOf(level) <= rank) index = i;
  });
  return index;
}
