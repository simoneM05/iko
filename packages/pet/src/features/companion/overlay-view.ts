import type { TFunction } from "i18next";
import type { CompanionSettings, Message } from "@thock/ipc";
import { workingOn, type ChatActivity } from "./activity";
import type { PermissionAsk } from "./permission";
import type { CompanionState } from "./physics";

/** All the overlay window shows, worked out in the main window: the overlay
 *  has no chats, no settings and no texts of its own. */
export interface OverlayView {
  /** Id of the design. */
  companion: string;
  size: CompanionSettings["size"];
  lively: boolean;
  shown: boolean;
  state: CompanionState;
  /** For who cannot see it. */
  label: string;
  card: OverlayCard | null;
  /** The two entries of its right-click menu. */
  menu: { open: string; kill: string };
}

export interface OverlayCard {
  /** The chat a click opens. */
  chat: string;
  title: string;
  line: string;
  /** "+2": other chats with something to tell. */
  more: string | null;
  ask: (PermissionAsk & { labels: Record<PermissionAsk["decisions"][number], string> }) | null;
}

export const VIEW_EVENT = "companion://view";
export const READY_EVENT = "companion://ready";
export const ACTION_EVENT = "companion://action";

export type OverlayAction =
  | { kind: "open"; chat: string | null }
  /** Off until it is turned on again in the settings. */
  | { kind: "kill" }
  | { kind: "answer"; ask: string; decision: PermissionAsk["decisions"][number] };

const MAX_LINE = 90;
const oneLine = (text: string) => {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > MAX_LINE ? `${line.slice(0, MAX_LINE - 1).trimEnd()}…` : line;
};

export interface ViewInput {
  prefs: CompanionSettings;
  activities: readonly ChatActivity[];
  /** Reads of the chat, for the one that is shown. */
  titleOf: (key: string) => string;
  messagesOf: (key: string) => readonly Message[];
  errorOf: (key: string) => string | null;
  askOf: (key: string) => PermissionAsk | null;
  t: TFunction;
}

function lineOf(kind: ChatActivity["kind"], key: string, { messagesOf, errorOf, t }: ViewInput): string {
  if (kind === "asking") return t("companion.card.asking");
  if (kind === "done") return t("companion.card.done");
  if (kind === "error") return oneLine(errorOf(key) ?? "") || t("companion.card.error");
  const work = workingOn(messagesOf(key));
  if (work.kind === "task") return oneLine(work.text);
  if (work.kind === "file") return oneLine(t("companion.card.file", { name: work.name }));
  if (work.kind === "tool" && work.name) return oneLine(t("companion.card.tool", { name: work.name }));
  return t("companion.card.working");
}

export function buildView(input: ViewInput): OverlayView {
  const { prefs, activities, t } = input;
  // "Only when needed" leaves plain work out, of the count too.
  const told = prefs.when === "needed" ? activities.filter(({ kind }) => kind !== "working") : activities;
  const first = told[0];
  const state = first?.kind ?? "resting";
  const base = {
    companion: prefs.selected,
    size: prefs.size,
    lively: prefs.motion === "lively",
    shown: prefs.enabled && (first !== undefined || prefs.when === "always"),
    state,
    menu: { open: t(first ? "companion.menu.chat" : "companion.menu.app"), kill: t("companion.menu.kill") },
  } as const;
  const stateName = t(`companion.states.${state}`);
  if (!first) return { ...base, label: stateName, card: null };
  const title = oneLine(input.titleOf(first.key));
  const ask = first.kind === "asking" && prefs.answer ? input.askOf(first.key) : null;
  return {
    ...base,
    label: `${title}: ${stateName}`,
    card: {
      chat: first.key,
      title,
      line: ask?.text ?? lineOf(first.kind, first.key, input),
      more: told.length > 1 ? `+${told.length - 1}` : null,
      ask: ask && {
        ...ask,
        labels: {
          allow: t("companion.card.allow"),
          always: t("companion.card.always"),
          deny: t("companion.card.deny"),
        },
      },
    },
  };
}
