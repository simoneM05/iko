// Open /tests/browser/release-shots.html with the Vite dev server running.
// The real AppShell filled with invented projects and conversations, no
// backend: where the pictures of the release notes come from (never from a
// real account; docs/release-notes.md). ?dark, ?rail, ?drawer (use a narrow
// viewport), ?lang=it, ?notes opens the release notes tab, ?limits the panel of
// the plan limits.
const q = new URLSearchParams(location.search);
localStorage.clear();
localStorage.setItem("thock.language", q.get("lang") ?? "en");
if (q.has("dark")) document.documentElement.classList.add("dark");

const HOUR = 3600_000;
const now = Date.now();
const answers: Record<string, unknown> = {
  get_app_settings: {},
  git_status: { branch: "feat/checkout", staged: [], unstaged: [], untracked: [], ahead: 0, behind: 0 },
  git_branches: [{ name: "main", isRemote: false }, { name: "feat/checkout", isRemote: false }],
  memory_list: { memory: null, user: null, pending: [] },
  list_built_in_agents: { agents: [], divisions: [] },
  git_log: { more: false, webUrl: null, commits: [] },
};
let callbacks = 0;
Object.assign(window, {
  __TAURI_INTERNALS__: {
    // Lists answer empty, anything else null: no command reaches a system.
    invoke: async (cmd: string) => (cmd in answers ? answers[cmd] : /list|detect|branches/.test(cmd) ? [] : null),
    transformCallback: () => ++callbacks,
    unregisterCallback: () => {},
    metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main", windowLabel: "main" } },
    convertFileSrc: (path: string) => path,
  },
  __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener: () => {} },
});

const [{ createRoot }, { MemoryRouter }, { useChatStore }, { EMPTY_SESSION }, { sessionKey }, { useUsageLimitsStore }, { useReleaseNotesTabStore }, { AppShell }] =
  await Promise.all([
    import("react-dom/client"),
    import("react-router-dom"),
    import("@thock/chat/features/chat/store"),
    import("@thock/chat/features/chat/store/stream"),
    import("@thock/chat/features/chat/store/persistence"),
    import("@thock/chat/features/chat/usage-limits"),
    import("@thock/workbench/features/update/notes-tab"),
    import("../../src/shell/AppShell"),
    import("../../src/index.css"),
    import("@thock/i18n"),
  ]);

const workspace = (id: string, name: string, extra: object = {}) => ({
  id, name, path: `/home/ada/${name}`, lastOpenedAt: now, sortOrder: null, groupId: null, ...extra,
});
const workspaces = [
  workspace("w1", "storefront"),
  workspace("w2", "mobile-app"),
  workspace("w3", "infrastructure"),
  workspace("w4", "design-system"),
];
const session = (engine: string, sessionId: string, project: string, title: string, hoursAgo: number, extra: object = {}) => ({
  engine, sessionId, workspacePath: `/home/ada/${project}`, filePath: "", fileSize: 1, fileMtimeMs: 0, title, preview: title,
  createdAt: now - (hoursAgo + 1) * HOUR, updatedAt: now - hoursAgo * HOUR, messageCount: 12, pinned: false, customTitle: null, ...extra,
});
const sessions = [
  session("claude", "s1", "storefront", "Guest checkout without an account", 0.1),
  session("codex", "s2", "storefront", "Faster product search", 1),
  session("claude", "s3", "storefront", "Translate the order emails", 5),
  session("claude", "s4", "storefront", "Fix the cart total with two discounts and a gift card", 26),
  session("codex", "s5", "mobile-app", "Offline mode for saved lists", 3),
  session("claude", "s6", "mobile-app", "Crash when the camera is denied", 50),
  session("claude", "s7", "infrastructure", "Nightly backups to a second region", 30),
];
const active = { engine: "claude", sessionId: "s1", workspacePath: "/home/ada/storefront" };
const message = (seq: number, role: string, text: string) => ({ seq, role, text, kind: "text", ts: new Date(now - (10 - seq) * 60_000).toISOString() });
const messages = [
  message(1, "user", "Let people check out without creating an account. Keep the order history for those who have one."),
  message(2, "assistant", [
    "Guest checkout works. An order no longer needs a user, only an email address.",
    "",
    "- `Order.userId` can now be empty, with a migration for the existing rows.",
    "- The confirmation email links to a page that opens without a login, for 30 days.",
    "- Signing up later with the same address adds the guest orders to the history.",
    "",
    "| Check | Result |",
    "| --- | --- |",
    "| Unit tests | 214 passed |",
    "| Checkout with an account | unchanged |",
    "| Checkout as a guest | works |",
  ].join("\n")),
  message(3, "user", "Good. Does the link stop working after 30 days?"),
  message(4, "assistant", "Yes. After 30 days the page asks for the email address and sends a new link. The old one stays invalid."),
];

useChatStore.setState({ init: async () => {} } as never);
createRoot(document.getElementById("root")!).render(
  <MemoryRouter>
    <AppShell />
  </MemoryRouter>,
);
setTimeout(() => {
  useChatStore.setState({
    active,
    openTabs: [active, { engine: "codex", sessionId: "s2", workspacePath: "/home/ada/storefront" }],
    workspaces,
    sessions,
    unseen: { "claude/s3": true },
    streamingByKey: { [sessionKey("codex", "s2", "/home/ada/storefront")]: true },
    bySession: {
      [sessionKey(active.engine, active.sessionId, active.workspacePath)]: {
        ...EMPTY_SESSION, messages, usage: { input_tokens: 62_000, output_tokens: 1_800, model_context_window: 200_000 },
      },
    },
    actionError: null,
  } as never);
  useUsageLimitsStore.setState({
    byEngine: {
      claude: {
        engine: "claude", receivedAt: now,
        windows: [
          { id: "five_hour", usedPercent: 34, resetsAt: (now + 2.4 * HOUR) / 1000 },
          { id: "seven_day", usedPercent: 58, resetsAt: (now + 70 * HOUR) / 1000 },
        ],
      },
    },
  });
  if (q.has("notes")) useReleaseNotesTabStore.getState().openTab();
  // Folds the list on a wide window, opens it as a drawer on a narrow one.
  if (q.has("rail") || q.has("drawer")) document.querySelector<HTMLElement>('button[aria-label*="sidebar" i], button[aria-label*="barra laterale" i]')?.click();
  if (q.has("limits")) {
    setTimeout(() => document.querySelector<HTMLElement>('[data-status-row] button[aria-label^="Plan limits"], [data-status-row] button[aria-label^="Limiti"]')?.click(), 600);
  }
}, 400);
