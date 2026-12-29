import type { EngineInfo } from "@thock/ipc";
import type { ActiveSession } from "./store/persistence";

/** Whether the engine can sum up a chat when asked. A backend that does not
 *  say is an older one, from when nobody asked. */
export function canCompactChats(engines: readonly EngineInfo[], engine: string | undefined): boolean {
  return engines.find((entry) => entry.id === engine)?.supportsCompact !== false;
}

/** Why a compaction cannot start, as a text of the app; null when it can.
 *  Said before anything is sent: `/compact` as a message is one more turn of
 *  the very chat it was meant to shorten. */
export function compactRefusal(
  engines: readonly EngineInfo[],
  tab: ActiveSession,
  keep?: string,
): "chat.compactUnsupported" | "chat.compactPlainOnly" | "chat.compactEmpty" | null {
  if (!canCompactChats(engines, tab.engine)) return "chat.compactUnsupported";
  const info = engines.find((entry) => entry.id === tab.engine);
  if (keep?.trim() && info?.supportsCompactInstructions === false) return "chat.compactPlainOnly";
  return tab.sessionId ? null : "chat.compactEmpty";
}
