// Open /tests/browser/bot-editor.html with the Vite dev server running.
//
// The real Agents pane and the real bot editor, driven by in-memory fixtures:
// each agent is a tile that grows into its card, pin and hide are in the card's
// menu, "Edit" leads to the full editor, the avatar studio repaints the generated
// avatar, and the prompt preview lists the blocks the model would receive. Every
// `bot_*` invoke is answered from the objects below — nothing is written to
// disk and no model is called.
import { useEffect, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import "../../src/index.css";
import i18n from "@thock/i18n";
import { BotsPane } from "@thock/settings/features/settings/agents-prompts/BotsPane";
import type { BotConfig } from "@thock/ipc";

const bot = (overrides: Partial<BotConfig>): BotConfig => ({
  id: "bot-1",
  slug: "tainai",
  name: "Granny",
  title: null,
  description: null,
  avatar: { type: "generated", foldShape: "flower", hue: 181, saturation: 49, eyes: "happy" },
  soul: "",
  instructions: "",
  capabilities: { skills: [], tools: [], mcpServers: [] },
  runtime: { kind: "direct", model: null, cwd: null, extraArgs: [], permissionMode: "ask" },
  memory: {
    enabled: true,
    writeApproval: false,
    memoryCharLimit: 2200,
    reviewEnabled: true,
    reviewEveryNTurns: 5,
  },
  source: "custom",
  builtinId: null,
  pinned: false,
  hidden: false,
  schemaVersion: 1,
  createdAt: Date.UTC(2026, 8, 1),
  updatedAt: Date.UTC(2026, 8, 29),
  ...overrides,
});

const bots: BotConfig[] = [
  bot({
    pinned: true,
    title: "Patient explainer",
    description: "Turns complex things into plain talk: conclusion first, then the reasoning.",
    soul: "You are \"Granny\", the best explainer in the family.\n\n- Talk like a friendly chat: give the conclusion first, then explain why.\n- When unsure, say plainly \"I'm not sure about this part\", then give the grounds for your judgment.",
    instructions: "# Responsibilities\n- Explain concepts, compare options, review key points.\n\n# Output format\n- At most 300 words.",
    capabilities: { skills: ["pdf-translate", "sql-explain"], tools: [], mcpServers: [] },
  }),
  bot({
    id: "bot-2",
    slug: "reviewer",
    name: "Code reviewer",
    title: "Strict code gatekeeper",
    description: "Flags only the problems that really affect runtime, sorted by severity.",
    avatar: { type: "generated", foldShape: "shield", hue: 321, saturation: 74, eyes: "focused" },
    runtime: { kind: "claude-code", model: null, cwd: "/tmp/ws", extraArgs: [], permissionMode: "ask" },
    capabilities: { skills: ["*"], tools: [], mcpServers: [] },
  }),
  bot({
    id: "bot-3",
    slug: "notes",
    name: "Meeting note-taker",
    title: "From recording to action items",
    description: "Extracts decisions, owners and deadlines.",
    avatar: { type: "emoji", value: "📝" },
    runtime: { kind: "codex", model: null, cwd: "/tmp/ws", extraArgs: [], permissionMode: "ask" },
    hidden: true,
  }),
];

const skills = [
  { id: "s1", key: "pdf-translate", name: "pdf-translate", description: "Use when translating a PDF or long document while keeping the original side by side", directory: "pdf-translate", readmeUrl: null, repoOwner: null, repoName: null, repoBranch: null, installedAt: null, managed: true, sourceKind: "managed" as const, readonly: false, targets: [], targetStates: {} },
  { id: "s2", key: "sql-explain", name: "sql-explain", description: "Explains a SQL query's execution plan and index hits", directory: "sql-explain", readmeUrl: null, repoOwner: null, repoName: null, repoBranch: null, installedAt: null, managed: true, sourceKind: "builtin" as const, readonly: true, targets: [], targetStates: {} },
];

let state = bots;

window.__TAURI_INTERNALS__.invoke = async (cmd: string, args?: Record<string, unknown>) => {
  switch (cmd) {
    case "bot_list":
      return state;
    case "list_built_in_agents":
      return {
        provider: { id: "p", displayName: "agency-agents", sourceUrl: "https://example.com", sourceRevision: "0123456789ab", license: "MIT" },
        divisions: [{ id: "eng", order: 0, icon: "wrench", color: "#3b82f6", label: "Engineering", count: 1, enabledCount: 1 }],
        agents: [{ id: "a1", divisionId: "eng", name: "Systems architect", description: "Designs starting from the edge cases", icon: "🏛", enabled: true }],
      };
    case "bot_update": {
      const id = args?.id as string;
      const patch = (args?.patch ?? {}) as Partial<BotConfig>;
      state = state.map((item) =>
        item.id === id ? { ...item, ...patch, title: patch.title || null, description: patch.description || null } : item,
      );
      return state.find((item) => item.id === id) ?? null;
    }
    case "bot_create": {
      const input = (args?.input ?? {}) as Partial<BotConfig> & { name: string };
      const created = bot({ ...input, id: `bot-${state.length + 1}`, slug: "new-bot" });
      state = [...state, created];
      return created;
    }
    case "bot_delete": {
      state = state.filter((item) => item.id !== args?.id);
      return true;
    }
    case "bot_duplicate":
      return null;
    case "skills_hub_query":
      return { targets: [], skills, generatedAt: Date.now() };
    default:
      return null;
  }
};

/** Query-param driver for screenshots and quick manual checks:
 *  `?open=1` opens the first agent's full editor, `&tab=Capabilities` clicks a section tab,
 *  `&preview=1` opens the prompt preview, `&theme=dark` flips the theme class. */
function Fixture() {
  const [ready, setReady] = useState(false);
  // Stable across renders: the query string never changes at runtime, and a
  // fresh URLSearchParams each render would re-run both effects forever.
  const params = useMemo(() => new URLSearchParams(window.location.search), []);

  useEffect(() => {
    if (params.get("theme") === "dark") {
      document.documentElement.classList.add("dark");
      document.body.style.background = "#0d0d0d";
    }
    setReady(true);
  }, [params]);

  useEffect(() => {
    if (!ready) return;
    const clicks: Array<() => Element | null | undefined> = [];
    if (params.get("open") === "1") {
      const labelled = (key: string) => () =>
        [...document.querySelectorAll("button")].find((el) => el.textContent === i18n.t(key));
      clicks.push(() => document.querySelector('[data-testid="bot-tile"]'));
      clicks.push(labelled("pages.agents.edit"), labelled("pages.agents.all"));
    }
    if (params.get("preview") === "1") {
      clicks.push(() =>
        [...document.querySelectorAll("button")].find((el) =>
          el.textContent?.includes(i18n.t("settings.botPreviewToggle")),
        ),
      );
    }
    const tab = params.get("tab");
    if (tab) {
      clicks.push(() =>
        [...document.querySelectorAll("button")].find((el) =>
          el.textContent?.startsWith(tab),
        ),
      );
    }
    const timers = clicks.map((find, index) =>
      window.setTimeout(() => (find() as HTMLElement | null)?.click(), 200 + index * 450),
    );
    return () => timers.forEach((timer) => window.clearTimeout(timer));
  }, [ready, params]);

  if (!ready) return null;
  return (
    <div className="min-h-screen bg-background-full p-8 text-text-primary">
      <div className="mx-auto w-full max-w-[820px] rounded-2xl border border-border-button-default bg-background-primary-default p-6">
        <BotsPane />
      </div>
    </div>
  );
}

createRoot(document.getElementById("fixture")!).render(<Fixture />);
