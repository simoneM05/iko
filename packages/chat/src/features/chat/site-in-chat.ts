import type { Message } from "@thock/ipc";
import { siteInText } from "@thock/workbench/features/site/local-site";
import { isCommandToolLabel } from "./artifact-panel/follow-edits";

/** A site named longer ago than this is probably not running any more. */
const QUESTIONS_BACK = 5;
/** The end of an output: a server says its address once it is up. */
const TAIL = 20_000;

const known = new WeakMap<Message, string | null>();

function siteOf(message: Message): string | null {
  const cached = known.get(message);
  if (cached !== undefined) return cached;
  let site: string | null = null;
  if (message.role === "assistant") site = siteInText(message.text);
  // Not a file that was read or searched: it may name any address.
  else if (message.role === "tool" && message.result != null && (isCommandToolLabel(message.text) || /output/i.test(message.text))) {
    const text = typeof message.result === "string" ? message.result : JSON.stringify(message.result).replace(/\\u001b/gi, "\x1b").replace(/\\[nrt]/g, "\n");
    site = siteInText(text.slice(-TAIL));
  }
  known.set(message, site);
  return site;
}

/** The site of this computer the agent spoke of last, from what its commands
 *  printed and what it wrote. Nothing is asked to the network. */
export function siteInChat(messages: readonly Message[]): string | null {
  let questions = 0;
  for (let i = messages.length - 1; i >= 0 && questions < QUESTIONS_BACK; i--) {
    if (messages[i].role === "user") questions++;
    const site = siteOf(messages[i]);
    if (site) return site;
  }
  return null;
}
