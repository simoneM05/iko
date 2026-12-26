import { mentionToken } from "../attachment-refs";
import { artifactsOf, useArtifacts } from "./store";

/** A message written over a page is about that page. In a conversation with
 *  only that one the agent knows; otherwise the message names it. */
export function withPageMention(key: string, text: string): string {
  const { openByKey, items, unsaved } = useArtifacts.getState();
  const path = openByKey[key];
  if (!path || !items[path] || text.trim().startsWith("/")) return text;
  const own = artifactsOf({ items, unsaved }, key);
  if (own.length === 1 && own[0].path === path) return text;
  const mention = mentionToken(path);
  return text.includes(mention) ? text : `${text.trimEnd()} ${mention}`;
}
