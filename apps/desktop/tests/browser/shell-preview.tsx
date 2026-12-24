// Open /tests/browser/shell-preview.html with the Vite dev server running.
// The real AppShell with one sample conversation and no backend: for looking
// at the layout (top bar, message column, composer, right pane). ?dark,
// ?lang=en, sample issues in the Tracker, ?column=750|960|1200|0,
// ?clean for a repository without changes, ?many for a few hundred.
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
    untracked: [{ path: "src/shell/pane/use-panels.ts", status: "added", additions: 64 }, { path: "note.txt", status: "added", additions: 2 },
      ...Array.from({ length: q.has("many") ? 300 : 0 }, (_, i) => ({ path: `src/features/part-${i % 9}/file-${i}.ts`, status: "added", additions: i + 1 }))],
  },
  git_commit_diff: "@@ -1,3 +1,3 @@\n import x;\n-const a = 1;\n+const a = 2;\n export {};\n",
  git_diff: ["diff --git a/x b/x", "--- a/x", "+++ b/x", "@@ -12,6 +12,8 @@ export function SidePanel() {", "   const open = panels.side !== null;", "-  const width = 320;", "+  const width = panels.width;", "+  const edge = useRef<HTMLDivElement>(null);", "   return (", "     <aside hidden={!open}>", "-      <Title />", "+      <PanelEdge ref={edge} size=\"width\" value={width} />", "     </aside>", ""].join("\n"),
  git_log: { more: true, webUrl: "https://github.com/o/r", commits: ([
    ["a1", "feat(ui): single top bar, one side panel at a time", ["b2"], [{ name: "feat/changes-panel", kind: "head" }], true, "- One top bar across the window.\n- The sidebar folds to icons.\n\nVerified: tsc, vitest."],
    ["b2", "Merge branch 'fix/terminal'", ["c3", "d4"], [], true, ""],
    ["c3", "feat: tracker editing and map", ["e5"], [{ name: "origin/feat/changes-panel", kind: "remote" }], false, ""],
    ["d4", "fix: end background commands with their CLI", ["e5"], [{ name: "fix/terminal", kind: "branch" }], false, ""],
    ["e5", "feat: shadcn/ui base, grouped sidebar", ["f6"], [{ name: "dev", kind: "branch" }, { name: "v0.2.0-rc.1", kind: "tag" }, { name: "origin/dev", kind: "remote" }], false, ""],
    ["f6", "chore: first commit", [], [], false, ""],
  ] as const).map(([id, summary, parents, refs, unpushed, body], i) => ({
    id: id.repeat(20), summary, parents: parents.map((p) => p.repeat(20)), refs, unpushed, body, author: i === 3 ? "Ada Lovelace" : "Simone", email: "dev@example.com",
    authoredAt: Date.now() - i * 5 * 3600_000, committedAt: Date.now() - i * 5 * 3600_000, ...(i === 1 && { committer: "GitHub" }),
  })) },
  git_commit_files: { total: 2, files: [{ path: "src/shell/AppShell.tsx", status: "modified", additions: 42, deletions: 18 }, { path: "src/shell/pane/blocks.ts", status: "added", additions: 30, deletions: 0 }] },
  git_stash_list: [{ id: "s1".repeat(20), message: "prova nuova barra", branch: "feat/changes-panel", createdAt: Date.now() - 7200_000 }, { id: "s2".repeat(20), message: "95688ad feat: shadcn/ui base", branch: "dev", createdAt: Date.now() - 3 * 86400_000 }],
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
