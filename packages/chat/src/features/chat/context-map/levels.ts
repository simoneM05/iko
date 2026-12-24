import type { ContextMessages, ContextUsage } from "@thock/ipc";
import type { ContextOff } from "../context-off";

/** The figures of the context map, level by level. Plain functions. */

export type Level = "top" | "messages" | "files" | "mcp" | "skill" | "instructions";

export interface Block {
  /** Unique in its level. For the overview, the level it opens. */
  id: string;
  tokens: number;
  /** Can be left out with a click. */
  switchable?: boolean;
}

/** Everything after the heaviest blocks of a page. */
export const REST = "+";
const PAGE = 11;

const sum = (blocks: readonly { tokens: number }[]) => blocks.reduce((total, block) => total + block.tokens, 0);
const heaviest = (blocks: Block[]) => blocks.filter((b) => b.tokens > 0).sort((a, b) => b.tokens - a.tokens);

/** What the messages are made of. The kinds are estimated from the stored
 *  conversation: they are fitted to the CLI's own figure, and what they do
 *  not explain goes under "other". */
export function messageBlocks(total: number, messages: ContextMessages | null): Block[] {
  const groups = Object.entries(messages?.groups ?? {}).map(([id, tokens]) => ({ id, tokens }));
  const estimated = sum(groups);
  const scale = estimated > total ? total / estimated : 1;
  const fitted = groups.map((group) => ({ ...group, tokens: Math.round(group.tokens * scale) }));
  return heaviest([...fitted, { id: "other", tokens: Math.max(0, total - sum(fitted)) }]);
}

export function buildLevels(
  usage: ContextUsage,
  messages: ContextMessages | null,
  off: ContextOff,
): Record<Level, Block[]> {
  const named = (items: ContextUsage["mcp"], hidden: readonly string[]) =>
    heaviest(
      items
        .filter((item) => !hidden.includes(item.name))
        .map((item) => ({ id: item.name, tokens: item.tokens, switchable: item.switchable })),
    );
  const mcp = named(usage.mcp, off.mcp);
  const skill = named(usage.skills, off.skills);
  const instructions = named(usage.instructions, []);
  const talk = messageBlocks(usage.messages, messages);
  const read = talk.find((block) => block.id === "files")?.tokens ?? 0;
  const files = Object.entries(messages?.files ?? {}).map(([id, tokens]) => ({ id, tokens }));
  const scale = read / Math.max(1, sum(files));
  return {
    top: heaviest([
      { id: "messages", tokens: usage.messages },
      { id: "system", tokens: usage.system },
      { id: "mcp", tokens: sum(mcp) },
      { id: "skill", tokens: sum(skill) },
      { id: "instructions", tokens: sum(instructions) },
    ]),
    messages: talk,
    files: heaviest(files.map((file) => ({ ...file, tokens: Math.round(file.tokens * scale) }))),
    mcp,
    skill,
    instructions,
  };
}

/** One screen of a level: the heaviest blocks, and one for all the others. */
export function pageOf(blocks: Block[], page: number): { shown: Block[]; rest: Block[] } {
  const from = blocks.slice(page * PAGE);
  if (from.length <= PAGE + 2) return { shown: from, rest: [] };
  return { shown: from.slice(0, PAGE), rest: from.slice(PAGE) };
}

/** What the last reply added, and where most of it went. */
export function growth(messages: ContextMessages | null): { tokens: number; most: string } | null {
  const grown = Object.entries(messages?.grown ?? {}).sort((a, b) => b[1] - a[1]);
  const tokens = grown.reduce((total, [, added]) => total + added, 0);
  return tokens >= 500 ? { tokens, most: grown[0][0] } : null;
}
