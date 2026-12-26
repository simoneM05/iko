/** Settings › Agenti: agents kept in memory, and a catalog with the real
 *  trades and made-up names. */
import type { BotConfig } from "@thock/ipc";

const bot = (id: string, name: string, title: string, look: [string, string, number, number], kind: BotConfig["runtime"]["kind"], description: string | null, more: Partial<BotConfig> = {}): BotConfig => ({
  id, slug: id, name, title, description,
  avatar: { type: "generated", foldShape: look[0], eyes: look[1], hue: look[2], saturation: look[3] },
  soul: `Sei ${name}. Parla in modo semplice.`, instructions: "",
  capabilities: { skills: [], tools: [], mcpServers: [] },
  runtime: { kind, model: null, cwd: null, extraArgs: [], permissionMode: "ask" },
  memory: { enabled: true, writeApproval: false, memoryCharLimit: 2200, reviewEnabled: true, reviewEveryNTurns: 5 },
  source: "custom", builtinId: null, pinned: false, hidden: false, schemaVersion: 1,
  createdAt: Date.UTC(2026, 8, 1), updatedAt: Date.UTC(2026, 8, 29), ...more,
});
let bots: BotConfig[] = [
  bot("nana", "Nana", "Spiega con parole semplici", ["petal", "happy", 31, 89], "claude-code", "Ti spiego le cose come a un amico: prima la conclusione, poi il perché.", { pinned: true }),
  bot("rino", "Rino", "Rilegge il codice", ["shield", "focused", 220, 85], "codex", "Rileggo quello che hai cambiato e ti dico cosa non va. I file non li tocco."),
  bot("bea", "Bea", "Scrive i testi", ["heart", "wink", 321, 74], "claude-code", "Titoli, pulsanti, messaggi: scrivo tutto con lo stesso tono."),
  bot("otto", "Otto", "Prepara le versioni", ["cloud", "calm", 145, 51], "direct", null),
  bot("zoe", "Zoe", "Trova gli errori", ["star", "curious", 259, 75], "codex", "Se qualcosa si rompe chiamami. Prima capisco perché, poi lo sistemo."),
  bot("verbali", "Verbali", "Riassume le riunioni", ["star", "calm", 0, 0], "direct", null, { avatar: { type: "emoji", value: "📝" }, hidden: true }),
];

const trades: [string, string, string, number][] = [
  ["academic", "Academic", "#8B5CF6", 6], ["design", "Design", "#EC4899", 9], ["engineering", "Engineering", "#3B82F6", 52], ["finance", "Finance", "#22C55E", 5],
  ["game-development", "Game Development", "#A855F7", 5], ["gis", "GIS", "#14B8A6", 13], ["healthcare", "Healthcare", "#0D9488", 3], ["marketing", "Marketing", "#F97316", 23],
  ["paid-media", "Paid Media", "#EAB308", 7], ["product", "Product", "#D946EF", 5], ["project-management", "Project Management", "#0EA5E9", 7], ["sales", "Sales", "#10B981", 9],
  ["security", "Security", "#EF4444", 12], ["spatial-computing", "Spatial Computing", "#06B6D4", 6], ["specialized", "Specialized", "#6366F1", 55], ["support", "Support", "#84CC16", 6], ["testing", "Testing", "#F59E0B", 9],
];
const on = new Set(["design-1", "engineering-2", "engineering-4"]);
const catalog = () => ({
  provider: { id: "p", displayName: "Agency Agents", sourceUrl: "https://example.com", sourceRevision: "459dce837db3", license: "MIT" },
  divisions: trades.map(([id, label, color, count], order) => ({ id, label, color, count, order, icon: "x", enabledCount: [...on].filter((agent) => agent.replace(/-\d+$/, "") === id).length })),
  agents: trades.flatMap(([id, label, , count]) => Array.from({ length: count }, (_, n) => ({
    id: `${id}-${n}`, divisionId: id, name: `${label} ${["Expert", "Reviewer", "Architect", "Planner"][n % 4]} ${n + 1}`,
    description: "Checks the work step by step and says what is worth changing first", icon: "🧭", enabled: on.has(`${id}-${n}`),
  }))),
});
const entry = (id: string, content: string) => ({ id, target: "memory", botId: "nana", content, source: "agent", createdAt: Date.now(), updatedAt: Date.now() });

export const answers = {
  bot_list: () => bots,
  bot_update: ({ id, patch }: { id: string; patch: Partial<BotConfig> }) => {
    const clean = Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined));
    bots = bots.map((item) => (item.id === id ? { ...item, ...clean } : item));
    return bots.find((item) => item.id === id) ?? null;
  },
  bot_create: ({ input }: { input: Partial<BotConfig> & { name: string } }) => {
    const next = { ...bot(`nuovo-${bots.length}`, input.name, "", ["star", "happy", 78, 72], "direct", null), ...input };
    bots = [...bots, next];
    return next;
  },
  bot_delete: ({ id }: { id: string }) => {
    bots = bots.filter((item) => item.id !== id);
    return true;
  },
  bot_duplicate: ({ id }: { id: string }) => {
    const source = bots.find((item) => item.id === id)!;
    const next = { ...source, id: `${id}-2`, slug: `${id}-2`, pinned: false };
    bots = [...bots, next];
    return next;
  },
  memory_list: ({ botId }: { botId: string | null }) => ({
    memory: { target: "memory", botId, entries: botId === "nana" ? [entry("m1", "Preferisci risposte brevi e in italiano.")] : [], used: 42, limit: 2200 },
    user: { target: "user", botId: "", entries: [], used: 0, limit: 1375 },
    pending: [],
  }),
  list_built_in_agents: catalog,
  get_built_in_agent_prompt: ({ agentId }: { agentId: string }) => ({ id: agentId, prompt: "# Your job\n\nYou check the work of others.\n\n- Say what is wrong first.\n- Then say why.\n".repeat(6), promptHash: "x" }),
  set_built_in_agent_enabled: ({ agentId, enabled }: { agentId: string; enabled: boolean }) => void (enabled ? on.add(agentId) : on.delete(agentId)),
  set_built_in_agent_division_enabled: ({ divisionId, enabled }: { divisionId: string; enabled: boolean }) => {
    for (const { id, divisionId: own } of catalog().agents) if (own === divisionId) if (enabled) on.add(id); else on.delete(id);
  },
};
