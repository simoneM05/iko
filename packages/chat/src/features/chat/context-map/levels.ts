import type { ContextItem, ContextMessages, ContextUsage } from "@thock/ipc";
import type { ContextOff, SwitchKind } from "../context-off";

/** The figures of the context map, level by level. Plain functions. */

export type Level = "top" | "messages" | "files" | "skill" | "mcp" | "instructions";

/** Something the user can switch. */
export interface Switchable {
  kind: SwitchKind;
  name: string;
}

export interface Block {
  /** Unique in its level. For the overview, the level it opens. */
  id: string;
  tokens: number;
  /** What a skill or a package is called on its block. */
  label?: string;
  /** The package a skill comes from. */
  pack?: string;
  /** A package: its skills that are on, and all of them. */
  count?: number;
  total?: number;
  /** What goes off with it; absent = it cannot. */
  off?: Switchable[];
}

/** One that is off, and where. */
export interface OffBlock extends Block {
  off: Switchable[];
  chat: boolean;
  project: boolean;
}

const sum = (blocks: readonly { tokens: number }[]) => blocks.reduce((total, block) => total + block.tokens, 0);
const heaviest = <T extends { tokens: number }>(blocks: T[]) => blocks.filter((b) => b.tokens > 0).sort((a, b) => b.tokens - a.tokens);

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

/** The package of a skill: "pack" of "pack:tdd". */
const packOf = (name: string): string | null => (name.includes(":") ? name.slice(0, name.indexOf(":")) : null);
const nameOfPlugin = (id: string) => (id.includes("@") ? id.slice(0, id.lastIndexOf("@")) : id);

const switches = (kind: SwitchKind, name: string): Switchable[] => [{ kind, name }];

function skillBlock(item: ContextItem): Block {
  const pack = packOf(item.name);
  return {
    id: item.name,
    tokens: item.tokens,
    label: pack ? item.name.slice(pack.length + 1) : item.name,
    ...(pack ? { pack } : {}),
    ...(item.switchable ? { off: switches("skill", item.name) } : {}),
  };
}

/** Skills still in, heaviest first. One that can no longer be left out is
 *  in, whatever was chosen before. */
function skillsOn(usage: ContextUsage, off: ContextOff): ContextItem[] {
  const plugins = [...off.plugins, ...usage.projectOff.plugins];
  // The project's own list has no say on the skills of a plugin.
  const isOff = (item: ContextItem) =>
    item.switchable && (off.skills.includes(item.name) || (!item.plugin && usage.projectOff.skills.includes(item.name)));
  return heaviest(
    usage.skills.filter(
      (item) => !isOff(item) && !(item.plugin && plugins.includes(item.plugin)),
    ),
  );
}

function mcpOn(usage: ContextUsage, off: ContextOff): ContextItem[] {
  const servers = [...off.mcp, ...usage.projectOff.mcp];
  // The servers a plugin brings are named after it.
  const plugins = [...off.plugins, ...usage.projectOff.plugins].map((id) => `plugin:${nameOfPlugin(id)}:`);
  return heaviest(
    usage.mcp.filter(
      (item) => !(item.switchable && servers.includes(item.name)) && !plugins.some((prefix) => item.name.startsWith(prefix)),
    ),
  );
}

/** The skills with every package as one block. */
function packed(on: ContextItem[], usage: ContextUsage): Block[] {
  const packs = new Map<string, ContextItem[]>();
  const blocks: Block[] = [];
  for (const item of on) {
    const pack = packOf(item.name);
    if (pack) packs.set(pack, [...(packs.get(pack) ?? []), item]);
    else blocks.push(skillBlock(item));
  }
  for (const [pack, items] of packs) {
    const total = new Set(
      [...usage.skills.map((item) => item.name), ...usage.projectOff.skills].filter((name) => packOf(name) === pack),
    ).size;
    if (total === 1) {
      blocks.push(skillBlock(items[0]));
      continue;
    }
    // A plugin goes off as such; without one, skill by skill.
    const plugin = items.find((item) => item.plugin)?.plugin;
    const off: Switchable[] = plugin
      ? [{ kind: "plugin", name: plugin }]
      : items.filter((item) => item.switchable).map((item) => ({ kind: "skill", name: item.name }));
    blocks.push({ id: `${pack}:`, label: pack, tokens: sum(items), count: items.length, total, ...(off.length ? { off } : {}) });
  }
  return heaviest(blocks);
}

export interface Levels extends Record<Level, Block[]> {
  /** Every skill that is on, on its own. */
  skills: Block[];
}

export function buildLevels(usage: ContextUsage, messages: ContextMessages | null, off: ContextOff): Levels {
  const on = skillsOn(usage, off);
  const mcp = mcpOn(usage, off).map(
    (item): Block => ({
      id: item.name,
      tokens: item.tokens,
      ...(item.switchable ? { off: switches("mcp", item.name) } : {}),
    }),
  );
  const instructions = heaviest(usage.instructions.map((item) => ({ id: item.name, tokens: item.tokens })));
  const talk = messageBlocks(usage.messages, messages);
  const read = talk.find((block) => block.id === "files")?.tokens ?? 0;
  const files = Object.entries(messages?.files ?? {}).map(([id, tokens]) => ({ id, tokens }));
  const scale = read / Math.max(1, sum(files));
  return {
    top: heaviest([
      { id: "messages", tokens: usage.messages },
      { id: "system", tokens: usage.system },
      { id: "mcp", tokens: sum(mcp) },
      { id: "skill", tokens: sum(on) },
      { id: "instructions", tokens: sum(instructions) },
    ]),
    messages: talk,
    files: heaviest(files.map((file) => ({ ...file, tokens: Math.round(file.tokens * scale) }))),
    mcp,
    skill: packed(on, usage),
    skills: on.map(skillBlock),
    instructions,
  };
}

/** What is off, heaviest first; weight 0 = not known, it was off before the
 *  measure. */
export function offBlocks(usage: ContextUsage, off: ContextOff, level: "skill" | "mcp"): OffBlock[] {
  const project = usage.projectOff;
  const every = (kind: SwitchKind, chat: string[], everywhere: string[], describe: (name: string) => Block): OffBlock[] =>
    [...new Set([...chat, ...everywhere])].map((name) => ({
      ...describe(name),
      off: [{ kind, name }],
      chat: chat.includes(name),
      project: everywhere.includes(name),
    }));
  if (level === "mcp") {
    const weight = (name: string) => usage.mcp.find((item) => item.name === name)?.tokens ?? 0;
    const known = off.mcp.filter((name) => usage.mcp.find((item) => item.name === name)?.switchable !== false);
    return sorted(every("mcp", known, project.mcp, (name) => ({ id: name, tokens: weight(name) })));
  }
  const plugins = every("plugin", off.plugins, project.plugins, (id) => {
    const items = usage.skills.filter((item) => item.plugin === id);
    return { id, label: nameOfPlugin(id), tokens: sum(items), ...(items.length ? { count: items.length, total: items.length } : {}) };
  });
  const gone = new Set(plugins.map((block) => block.id));
  const alone = (name: string) => {
    const item = usage.skills.find((skill) => skill.name === name);
    return !item || (item.switchable && !gone.has(item.plugin ?? ""));
  };
  const skills = every("skill", off.skills.filter(alone), project.skills.filter((name) => !usage.skills.find((item) => item.name === name)?.plugin), (name) =>
    skillBlock(usage.skills.find((item) => item.name === name) ?? { name, tokens: 0, switchable: true }),
  );
  return sorted([...plugins, ...skills]);
}

const sorted = (blocks: OffBlock[]) => blocks.sort((a, b) => b.tokens - a.tokens || a.id.localeCompare(b.id));

/** Packages and single skills with this in their name. */
export function searchSkills(levels: Levels, query: string): Block[] {
  const wanted = query.trim().toLowerCase();
  const has = (block: Block) => (block.label ?? block.id).toLowerCase().includes(wanted);
  const packs = levels.skill.filter((block) => block.count !== undefined && has(block));
  return heaviest([...packs, ...levels.skills.filter(has)]);
}

/** What the last reply added, and where most of it went. */
export function growth(messages: ContextMessages | null): { tokens: number; most: string } | null {
  const grown = Object.entries(messages?.grown ?? {}).sort((a, b) => b[1] - a[1]);
  const tokens = grown.reduce((total, [, added]) => total + added, 0);
  return tokens >= 500 ? { tokens, most: grown[0][0] } : null;
}
