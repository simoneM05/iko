import { useEffect } from "react";
import type { Message } from "@thock/ipc";
import { useArtifacts } from "./store";

/** Past this, what is being written is an answer to read and not a line on
 *  what the agent is about to do. */
const ANSWER_TEXT = 280;

/**
 * A question asked while a page fills the conversation, and not about it: the
 * page goes back to its place as soon as there is something to read or to
 * decide in the chat. When the turn ends the rest is caught by `followTurnEnd`.
 */
export function useAnswerInChat(key: string | null, messages: readonly Message[], streaming: boolean): void {
  const waiting = useArtifacts((s) => key !== null && s.openByKey[key] !== undefined && s.asked[key]?.path === s.openByKey[key]);
  let read = false;
  if (waiting && streaming) {
    for (let i = messages.length - 1; i >= 0 && messages[i].role !== "user" && !read; i--) {
      const { role, text, grant } = messages[i];
      read = role === "assistant" ? text.length > ANSWER_TEXT : role === "grant" && (grant?.status ?? "pending") === "pending";
    }
  }
  useEffect(() => {
    if (read && key !== null) useArtifacts.getState().answerInChat(key);
  }, [read, key]);
}
