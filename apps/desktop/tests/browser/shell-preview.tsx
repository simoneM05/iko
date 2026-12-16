// Open /tests/browser/shell-preview.html with the Vite dev server running.
// The real AppShell with one sample conversation and no backend: for looking
// at the layout (top bar, message column, composer, right pane). ?dark,
// ?lang=en, sample issues in the Tracker, ?column=750|960|1200|0,
// ?clean for a repository without changes.
const q = new URLSearchParams(location.search);
localStorage.clear();
localStorage.setItem("thock.language", q.get("lang") ?? "it");
if (q.get("column")) localStorage.setItem("thock.chat-column-width:v1", q.get("column")!);
if (q.has("dark")) document.documentElement.classList.add("dark");

const answers: Record<string, unknown> = { get_app_settings: {}, list_workspaces: [], detect_engines: [],
  git_status: q.has("clean") ? { branch: "dev", staged: [], unstaged: [], untracked: [], ahead: 0, behind: 0 } : {
    branch: "feat/changes-panel", ahead: 2, behind: 0,
    staged: [{ path: "src/shell/AppShell.tsx", status: "modified", additions: 42, deletions: 18 }],
    unstaged: [
      { path: "src/shell/AppShell.tsx", status: "modified", additions: 3, deletions: 1 },
      { path: "src/shell/pane/SidePanel.tsx", status: "modified", additions: 120, deletions: 64 },
      { path: "docs/ui-ux-spec.md", status: "modified", additions: 12, deletions: 9 },
      { path: "src/old/RightPane.tsx", status: "deleted", additions: 0, deletions: 126 },
    ],
    untracked: [{ path: "src/shell/pane/use-panels.ts", status: "added", additions: 64 }, { path: "note.txt", status: "added", additions: 2 }],
  },
  git_branches: [{ name: "dev", isRemote: false }, { name: "feat/changes-panel", isRemote: false }, { name: "origin/main", isRemote: true }],
  gh_login_get: { enabled: true, available: true, command: "gh auth token", host: "api.github.com" },
  git_github_issues: {
    repo: "o/r",
    relations: true,
    issues: [1, 2, 3, 4, 5].map((number) => ({
      number, title: `Issue ${number}`, url: "", closed: false, labels: [], assignees: [], comments: 0, updatedAt: "2026-12-15T10:00:00Z", createdAt: "2026-12-01T10:00:00Z",
      parent: null, blockedBy: number === 2 ? [1] : [], subTotal: 0, subDone: 0, issueType: null,
    })),
  },
};
let callbacks = 0;
Object.assign(window, {
  __TAURI_INTERNALS__: {
    invoke: async (cmd: string) => (cmd in answers ? answers[cmd] : null),
    transformCallback: () => ++callbacks,
    unregisterCallback: () => {},
    metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main", windowLabel: "main" } },
    convertFileSrc: (path: string) => path,
  },
  __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener: () => {} },
});

const [{ createRoot }, { MemoryRouter }, { useChatStore }, { EMPTY_SESSION }, { sessionKey }, { AppShell }] = await Promise.all([
  import("react-dom/client"),
  import("react-router-dom"),
  import("@thock/chat/features/chat/store"),
  import("@thock/chat/features/chat/store/stream"),
  import("@thock/chat/features/chat/store/persistence"),
  import("../../src/shell/AppShell"),
  import("../../src/index.css"),
  import("@thock/i18n"),
]);

const active = { engine: "claude", sessionId: "s1", workspacePath: "/p/thock" };
const messages = Array.from({ length: 12 }, (_, i) => ({
  seq: i + 1,
  ts: Date.now() - (12 - i) * 60_000,
  role: i % 2 ? "assistant" : "user",
  kind: "text",
  text: i % 2 ? `Risposta ${i}.\n\n\`\`\`md\n## Verifica\n- Esegui lint e test.\n\`\`\`\n\nControllo se lo strumento è disponibile.` : `Domanda ${i}`,
}));
useChatStore.setState({ init: async () => {} } as never);
createRoot(document.getElementById("root")!).render(
  <MemoryRouter>
    <AppShell />
  </MemoryRouter>,
);
setTimeout(() => {
  useChatStore.setState({
    active,
    workspaces: [{ id: "w", path: active.workspacePath, name: "thock", createdAt: 0 }],
    bySession: { [sessionKey(active.engine, active.sessionId, active.workspacePath)]: { ...EMPTY_SESSION, messages } },
  } as never);
}, 300);
