import { en } from "@thock/i18n/messages/en";
import { it } from "@thock/i18n/messages/it";
import type { Message } from "@thock/ipc";

/** The user row the host writes to run its own compaction. The timeline turns
 *  it into the grey curtain line instead of a bubble. */
export const COMPACT_COMMAND_TEXT = "/compact";

/** Role tag on Claude Code's compaction summary row (the transcript line the
 *  CLI stamps with `isCompactSummary`). Mirrors `COMPACT_SUMMARY_ROLE` in
 *  `src-tauri/src/history/extract.rs`; the two strings must stay identical. */
export const COMPACT_SUMMARY_ROLE = "__compact_summary__";

/** Nudge the app sent after a compaction up to 0.7.10: transcripts have it.
 *  Identity for the renderer, so every shipped locale counts; the `Messages` type keeps the
 *  keys honest (a rename breaks the build, not the filter). */
const RESUME_TEXTS: readonly string[] = [
  it.chat.autoCompactResume,
  en.chat.autoCompactResume,
  // Retired locales: transcripts written while they shipped still carry them.
  "自动压缩已完成，请继续之前的任务；若已无待办，简要说明即可。",
  "자동 압축이 완료되었습니다. 이전 작업을 계속하세요. 남은 작업이 없으면 짧게 알려주세요.",
];

/** The command, with what the user asked to keep after it. */
export function compactCommand(keep?: string): string {
  const wanted = keep?.replace(/\s+/g, " ").trim();
  return wanted ? `${COMPACT_COMMAND_TEXT} ${wanted}` : COMPACT_COMMAND_TEXT;
}

/** True for the compaction command row, with or without its request. It stays visible — as one grey line —
 *  so a compaction remains traceable after it finished; the bubble it used to
 *  render as is what users flagged. */
export function isCompactCommandRow(
  message: Pick<Message, "role" | "text">,
): boolean {
  return message.role === "user" && /^\/compact(\s|$)/.test(message.text.trim());
}

/** True for the summary Claude Code writes after compacting, which a history
 *  reload parses back from the transcript. Identity is the CLI's role tag, not
 *  the body: older CLIs write no marker, and a user can paste the same header —
 *  neither may turn into, or vanish from, a bubble (issue #1603). */
export function isCompactSummaryRow(
  message: Pick<Message, "role">,
): boolean {
  return message.role === COMPACT_SUMMARY_ROLE;
}

/** What the summary says to a reader: the CLI puts a few lines for the model
 *  before it, up to a line with "Summary:". */
export function compactSummaryText(text: string): string {
  const start = /^Summary:[ \t]*$/m.exec(text);
  return (start ? text.slice(start.index + start[0].length) : text).trim();
}

/** True for the post-compaction nudge, which never renders: the reply it
 *  triggers is the visible part. History pages reload from the engine's
 *  transcript, where these rows carry no marker, so the texts are the
 *  identity; a re-sent nudge may carry a frozen agent block, hence the prefix
 *  test. */
export function isResumeNudgeRow(
  message: Pick<Message, "role" | "text">,
): boolean {
  if (message.role !== "user") return false;
  const text = message.text.trim();
  return RESUME_TEXTS.some((prefix) => text.startsWith(prefix));
}
