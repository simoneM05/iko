// Open /tests/browser/settings-preview.html with the Vite dev server running.
// The real settings pages with made-up data and no backend: ?page=usage,
// ?dark, ?lang=en; ?page=skills and ?page=mcp show those pages of the left
// panel. Each area keeps its own answers in ./settings-preview.
const q = new URLSearchParams(location.search);
localStorage.clear();
localStorage.setItem("thock.language", q.get("lang") ?? "it");
if (q.has("dark")) document.documentElement.classList.add("dark");

type Answers = Record<string, unknown | ((args: Record<string, unknown>) => unknown)>;
const areas = import.meta.glob<{ answers: Answers }>("./settings-preview/*.ts", { eager: true });
const answers: Answers = Object.assign({}, ...Object.values(areas).map((area) => area.answers));
const missing = new Set<string>();
answers.get_app_settings = { ...(answers.get_app_settings as object), theme: q.has("dark") ? "dark" : "light", language: q.get("lang") ?? "it" };
let callbacks = 0;
Object.assign(window, {
  __TAURI_INTERNALS__: {
    invoke: async (cmd: string, args: Record<string, unknown> = {}) => {
      if (!(cmd in answers) && !missing.has(cmd)) {
        missing.add(cmd);
        console.info(`settings-preview: no answer for ${cmd}`);
      }
      const answer = answers[cmd] ?? null;
      return typeof answer === "function" ? (answer as (args: Record<string, unknown>) => unknown)(args) : answer;
    },
    transformCallback: () => ++callbacks,
    unregisterCallback: () => {},
    metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main", windowLabel: "main" } },
    convertFileSrc: (path: string) => path,
  },
  __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener: () => {} },
});

const [{ createRoot }, { MemoryRouter }, { useChatStore }, { default: SettingsPage }, { SkillsPage }, { McpPage }] = await Promise.all([
  import("react-dom/client"),
  import("react-router-dom"),
  import("@thock/chat/features/chat/store"),
  import("@thock/settings/features/settings/SettingsPage"),
  import("@thock/agents/features/skills/SkillsPage"),
  import("@thock/mcp/features/mcp/McpPage"),
  import("../../src/index.css"),
  import("@thock/i18n"),
]);
const { engines, workspaces, workspaceGroups } = await import("./settings-preview/shared");
useChatStore.setState({ engines, workspaces, workspaceGroups } as never);

const PanelPage = { skills: SkillsPage, mcp: McpPage }[q.get("page") ?? ""];
createRoot(document.getElementById("root")!).render(
  <MemoryRouter initialEntries={[`/settings?page=${q.get("page") ?? "general"}`]}>
    {PanelPage ? <div className="h-screen bg-panel"><PanelPage onClose={() => {}} /></div> : <SettingsPage />}
  </MemoryRouter>,
);
