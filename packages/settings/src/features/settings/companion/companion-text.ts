import type { TFunction } from "i18next";
import type { CompanionEntry } from "@thock/pet/features/companion/companion-store";
import { MAX_NAME, type Companion, type CompanionError } from "@thock/pet/features/companion/format";

/** The name on screen: its own, or the one of its model. */
export function companionName({ model, companion }: CompanionEntry, t: TFunction): string {
  return companion.name.trim() || t(`companion.models.${model ?? companion.shape.body}`);
}

/** A model keeps no name of its own, so it follows the language of the app. */
export function withoutModelName(entry: CompanionEntry, companion: Companion, t: TFunction): Companion {
  return entry.model && companion.name === t(`companion.models.${entry.model}`) ? { ...companion, name: "" } : companion;
}

/** "Core 2", within the length a name may have. */
export function copyName(name: string): string {
  return `${[...name].slice(0, MAX_NAME - 2).join("").trimEnd()} 2`;
}

/** What is wrong with a file, in words. */
export function companionErrorText(error: CompanionError, t: TFunction): string {
  const text = t(`companion.errors.${error.code}`, { ...error });
  const { suggestion } = error as { suggestion?: string };
  return suggestion ? `${text}. ${t("companion.errors.suggestion", { value: suggestion })}` : text;
}
