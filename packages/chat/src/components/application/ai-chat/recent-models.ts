import { readStoredJson, writeStored } from "@thock/ipc/storage";
import { CLI_DISPLAY_NAMES } from "@thock/ui/components/foundations/icons/engine-brands";
import type { MenuOption, ModelOption } from "./cli-menu";

/**
 * The short list of the model menu: the models last picked, filled up with
 * the one each installed engine is set to, then with those of the engine in
 * use. Engines that cannot be picked now stay out of it.
 */

const RECENT_MODELS_KEY = "thock.chat.recent-models:v1";
export const RECENT_MODELS_MAX = 5;

export interface ModelPick {
  engine: string;
  /** "" is the engine's own default. */
  id: string;
}

export interface ShortListRow extends ModelPick {
  label: string;
}

const same = (a: ModelPick, b: ModelPick) => a.engine === b.engine && a.id === b.id;

export function readRecentModels(): ModelPick[] {
  return (
    readStoredJson(RECENT_MODELS_KEY, (value) =>
      Array.isArray(value)
        ? value
            .filter(
              (item): item is ModelPick =>
                !!item && typeof item === "object" && typeof item.engine === "string" && typeof item.id === "string",
            )
            .map(({ engine, id }) => ({ engine, id }))
            .slice(0, RECENT_MODELS_MAX)
        : null,
    ) ?? []
  );
}

/** Adds a pick on top of the list on screen. One already in it keeps its
 *  place: a list that reorders under the hand cannot be used from memory. */
export function rememberModel(shown: ModelPick[], pick: ModelPick): ModelPick[] {
  const list = shown.map(({ engine, id }) => ({ engine, id }));
  if (!list.some((item) => same(item, pick))) list.unshift({ engine: pick.engine, id: pick.id });
  return list.slice(0, RECENT_MODELS_MAX);
}

export function storeRecentModels(recent: ModelPick[]): void {
  writeStored(RECENT_MODELS_KEY, JSON.stringify(recent));
}

export function shortModelList({ recent, options, value, models, modelsByEngine }: {
  recent: ModelPick[];
  options: MenuOption[];
  /** The engine in use. */
  value: string;
  /** Selected model id per engine. */
  models: Record<string, string>;
  modelsByEngine: Record<string, ModelOption[]>;
}): ShortListRow[] {
  const usable = new Map(options.filter((o) => !o.disabled || o.id === value).map((o) => [o.id, o]));
  const selected = (engine: string): ModelPick => ({ engine, id: models[engine] ?? "" });
  const current = selected(value);

  const row = (pick: ModelPick): ShortListRow | null => {
    const option = usable.get(pick.engine);
    if (!option) return null;
    const model = modelsByEngine[pick.engine]?.find((m) => m.id === pick.id);
    if (model) return { ...pick, label: model.label };
    // Not in the catalog: gone, unless it is what the engine is set to.
    if (!same(pick, selected(pick.engine))) return null;
    return { ...pick, label: CLI_DISPLAY_NAMES[pick.engine] ?? option.label };
  };

  const rows: ShortListRow[] = [];
  const add = (pick: ModelPick) => {
    const next = rows.some((r) => same(r, pick)) ? null : row(pick);
    if (next) rows.push(next);
  };
  recent.forEach(add);
  add(current);
  options.forEach((option) => add(selected(option.id)));
  for (const model of modelsByEngine[value] ?? []) {
    if (rows.length >= RECENT_MODELS_MAX) break;
    add({ engine: value, id: model.id });
  }

  // The one in use is always there, even past the end of the list.
  const list = rows.slice(0, RECENT_MODELS_MAX);
  if (!list.some((r) => same(r, current))) {
    const now = rows.find((r) => same(r, current));
    if (now) list[list.length - 1] = now;
  }
  return list;
}
