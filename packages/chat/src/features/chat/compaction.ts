import type { EngineInfo } from "@thock/ipc";
import { matchCompact } from "../../components/application/ai-chat/app-commands";
import { readPrompt } from "./attachment-refs";
import type { ActiveSession } from "./store/persistence";

/** Whether the engine can sum up a chat when asked. A backend that does not
 *  say is an older one, from when nobody asked. */
export function canCompactChats(engines: readonly EngineInfo[], engine: string | undefined): boolean {
  return engines.find((entry) => entry.id === engine)?.supportsCompact !== false;
}

/** What a message on its way out asks to keep, when it is a `/compact`; null
 *  when it is an ordinary message. Attachments are told apart: they are not
 *  words about what to keep. */
export function compactRequest(
  prompt: string,
  images: readonly string[],
  workspacePath: string | null,
): { keep: string; attached: boolean } | null {
  const sent = readPrompt(prompt);
  const keep = matchCompact(sent.text, workspacePath);
  if (keep === null) return null;
  return { keep, attached: images.length + sent.files.length + sent.texts.length > 0 };
}

export type CompactRefusal =
  | "chat.compactUnsupported"
  | "chat.compactPlainOnly"
  | "chat.compactNoAttachments"
  | "chat.compactEmpty";

/** Why a compaction cannot start, as a text of the app; null when it can.
 *  Said before anything is sent: `/compact` as a message is one more turn of
 *  the very chat it was meant to shorten. */
export function compactRefusal(
  engines: readonly EngineInfo[],
  tab: ActiveSession,
  keep?: string,
  /** `later`: it leaves after the turn that runs, which may be the one that
   *  opens the session. */
  { attached = false, later = false }: { attached?: boolean; later?: boolean } = {},
): CompactRefusal | null {
  if (!canCompactChats(engines, tab.engine)) return "chat.compactUnsupported";
  const info = engines.find((entry) => entry.id === tab.engine);
  if (keep?.trim() && info?.supportsCompactInstructions === false) return "chat.compactPlainOnly";
  if (attached) return "chat.compactNoAttachments";
  return tab.sessionId || later ? null : "chat.compactEmpty";
}
