import { readStoredJson, writeStored } from "@thock/ipc/storage";
import { EFFORT_LEVELS, type EffortLevel } from "../../../components/application/ai-chat/effort-levels";

/**
 * The effort last used with each model, so that choosing a model brings its own
 * back. Per engine: the same model may run through several.
 */

const MODEL_EFFORTS_KEY = "thock.chat.model-efforts:v1";

type ModelEfforts = Record<string, Record<string, EffortLevel>>;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);

const isLevel = (value: unknown): value is EffortLevel =>
  (EFFORT_LEVELS as readonly unknown[]).includes(value);

function readAll(): ModelEfforts {
  return readStoredJson(MODEL_EFFORTS_KEY, (value) => (isRecord(value) ? (value as ModelEfforts) : null)) ?? {};
}

export function readModelEffort(engine: string, model: string): EffortLevel | undefined {
  const byModel: unknown = readAll()[engine];
  // hasOwn: a model id is outside text, it must not reach the prototype.
  if (!isRecord(byModel) || !Object.prototype.hasOwnProperty.call(byModel, model)) return undefined;
  const level = byModel[model];
  return isLevel(level) ? level : undefined;
}

/** Values that are not one of our levels (an engine's own word) are ignored. */
export function rememberModelEffort(engine: string, model: string, effort: string): void {
  if (!isLevel(effort) || readModelEffort(engine, model) === effort) return;
  const all = readAll();
  const byModel = isRecord(all[engine]) ? all[engine] : {};
  writeStored(MODEL_EFFORTS_KEY, JSON.stringify({ ...all, [engine]: { ...byModel, [model]: effort } }));
}
