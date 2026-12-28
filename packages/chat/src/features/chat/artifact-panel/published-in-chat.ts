import type { Message } from "@thock/ipc";
import { isClaudeArtifact } from "@thock/workbench/features/site/web-page";

const LINK = /https:\/\/claude\.ai\/[\w\-/]+/g;
/** Tools that publish; one that lists or reads names pages of others too. */
const PUBLISHES = (label: string) => /artifact/i.test(label) && !/list|read|get|search|view/i.test(label);
/** Titles are close to their address in what the tool answers. */
const NEAR = 600;

/** The pages a conversation published on claude.ai: what the publishing tools
 *  answered, and the links Claude wrote. Not what the user pasted. */
export function publishedInChat(messages: readonly Message[]): { url: string; title: string }[] {
  const found = new Map<string, string>();
  const add = (url: string, title: string) => {
    if (isClaudeArtifact(url) && !found.get(url)) found.set(url, title);
  };
  for (const { role, text, result } of messages) {
    if (role === "assistant") {
      for (const [, title, url] of text.matchAll(/\[([^\]\n]{1,200})\]\((https:\/\/claude\.ai\/[\w\-/]+)/g)) add(url, /^https?:/.test(title) ? "" : title);
      for (const [url] of text.matchAll(LINK)) add(url, "");
    } else if (role === "tool" && result != null && PUBLISHES(text)) {
      const answer = typeof result === "string" ? result : JSON.stringify(result).replace(/\\"/g, '"');
      for (const match of answer.matchAll(LINK)) {
        const around = answer.slice(Math.max(0, match.index - NEAR), match.index + NEAR);
        add(match[0], /"title"\s*:\s*"([^"]{1,200})"/.exec(around)?.[1] ?? "");
      }
    }
  }
  return [...found].map(([url, title]) => ({ url, title }));
}
