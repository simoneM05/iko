// Open /tests/browser/release-shots.html with the Vite dev server running.
// The real AppShell filled with invented projects and conversations, no
// backend: where the pictures of the release notes come from (never from a
// real account; docs/release-notes.md). ?dark, ?rail, ?drawer (use a narrow
// viewport), ?lang=it, ?notes opens the release notes tab (?notes=0.6.0: announcing that version), ?limits the panel of
// the plan limits, ?new a conversation that has not started, ?context the
// panel of the context, ?map its map, ?fresh the summary for a new chat, ?out
// a used-up limit with a message that waits, ?paste a long paste attached,
// ?bar the small window of the icon in the computer's bar, ?panels a project with files and changes for the top-right panels,
// ?thread a finished job with commands and agents, ?thread=live the same one
// while it works, ?grow writes a long answer in it, line by line (the view must
// stay on the last one), ?commands with every command in sight,
// ?asks the card an agent asks the user with (?asks=file, ?asks=show, ?asks=site other questions),
// ?permit the card where Codex asks to run a command,
// ?panel=mcp the MCP page of the left panel with invented servers (also skills, tasks, tracker, artifacts),
// ?crowd a full sidebar: six projects, a worktree and some 120 conversations,
// ?click=A|B presses the buttons whose name starts with A, then B.
// ?demo a day of work in every page of the panel, that answers when used (demo-data.ts).
const q = new URLSearchParams((window as { shots?: string }).shots ?? location.search);
localStorage.clear();
localStorage.setItem("thock.language", q.get("lang") ?? "en");
if (q.has("commands")) localStorage.setItem("thock.ui.prefs", JSON.stringify({ toolRows: "open" }));
if (q.has("dark")) document.documentElement.classList.add("dark");

const HOUR = 3600_000;
const now = Date.now();
const answers: Record<string, unknown> = {
  get_app_settings: { theme: q.has("dark") ? "dark" : "light", language: "system", sidebarThreadLimit: 5, composerSendShortcut: "enter", terminalShellPath: null, customModels: {} },
  terminal_shells: [{ name: "zsh", path: "/bin/zsh" }, { name: "bash", path: "/bin/bash" }],
  autostart_get: false,
  git_status: { branch: "feat/checkout", staged: [], unstaged: [], untracked: [], ahead: 0, behind: 0 },
  git_branches: [{ name: "main", isRemote: false }, { name: "feat/checkout", isRemote: false }],
  memory_list: { memory: null, user: null, pending: [] },
  list_built_in_agents: { agents: [], divisions: [] },
  git_log: { more: false, webUrl: null, commits: [] },
};
const item = (name: string, tokens: number, switchable = true, plugin?: string) => ({ name, tokens, switchable, plugin });
answers.context_usage = {
  total: 64_200, max: 200_000, system: 13_600, messages: 41_000,
  mcp: [item("GitHub", 3100), item("Notion", 2200), item("Figma", 1600), item("Sentry", 900)],
  skills: [["dataviz", 482], ["claude-api", 395], ["google-workspace", 330], ["pptx", 328], ["frontend-design", 324], ["xlsx", 324], ["docx", 320], ["browser", 285], ["update-config", 236], ["pdf", 228], ["code-review", 190], ["deep-research", 176], ["skill-creator", 160], ["playground", 152], ["schedule", 148], ["web-testing", 136], ["changelog", 128]].map(([name, tokens]) => item(name as string, tokens as number)).concat(
    ["tdd", "code-review", "research", "prototype", "grilling", "wizard", "pr"].map((name, i) => item(`engineering:${name}`, 210 - i * 14, true, "engineering@team")),
    ["docx", "xlsx", "pptx", "pdf", "docs"].map((name, i) => item(`office:${name}`, 340 - i * 22, true, "office@team")),
    ["ask", "triage", "handoff", "teach", "to-spec", "to-tickets", "wait-what", "wayfinder", "loop", "schedule-run", "verify", "simplify", "init", "run", "security", "graphs", "maps", "seo", "copy-edit", "translate", "transcribe", "diagrams", "release", "migrate", "bench", "profile", "lint-fix", "types", "a11y", "i18n", "email", "invoice", "contracts", "hiring", "roadmap", "retro"].map((name, i) => item(name, 124 - i * 3)),
  ),
  instructions: [item("/home/ada/storefront/AGENTS.md", 2100, false), item("/home/ada/storefront/CLAUDE.md", 600, false)],
  projectOff: { skills: ["brand-voice"], mcp: [], plugins: [] }, pending: 0,
};
answers.context_messages = {
  groups: { files: 17_000, commands: 11_000, replies: 8_000, images: 3_000, mine: 1_200 },
  files: { "/s/pnpm-lock.yaml": 5600, "/s/checkout.ts": 3900, "/s/ExpiredLink.tsx": 2300, "/s/confirm-order.ts": 1900, "/s/orders.test.ts": 1400, "/s/email.css": 900 },
  grown: { files: 9_800, commands: 1_600, replies: 700 },
};
answers.context_read_instructions = "# Storefront\n\nThe site is **Next.js**. Orders live in `src/orders`, emails in `src/emails`.\n\n## How to work\n- Read `orders.test.ts` before changing the checkout.\n- Texts for customers are short and polite.\n\n## Before you finish\n- Run `pnpm test` and `pnpm build`.\n";
answers.context_summary = "## Goal\nLet people check out **without an account**, and keep the order history for those who have one.\n\n## Done\n- `Order.userId` can be empty, with a migration.\n- The confirmation link opens without a login for 30 days.\n\n## Open\n- The text of the *expired link* page.\n\n## Next step\nWrite the page in `src/checkout/ExpiredLink.tsx`.";
const permissions = ["auto", "manual", "plan", "bypass"];
const day = (add: number) => new Date(now + add * 24 * HOUR).toLocaleDateString("sv");
const task = (id: number, text: string, dueDay: string | null, dueTime: string | null = null, doneAt: number | null = null) =>
  ({ id, text, notes: "", dueDay, dueTime, remindBefore: dueTime ? 0 : null, issue: null, createdAt: now, doneAt, notifiedAt: null });
answers.tasks_list = [
  task(1, "Answer Ada about the refund", day(-1)), task(2, "Try the checkout as a guest", day(0), "23:30"),
  task(3, "Read the order emails again", day(1)), task(4, "New icon for mobile-app", null), task(5, "Move the backups", null, null, now),
];
answers.tray_available = true;
// ?codex=none|key|waiting|code|done|failed how the sign-in to Codex stands.
answers.codex_account = { kind: q.get("codex") === "key" ? "apiKey" : null, plan: null, needsOpenai: true };
if (q.has("codex")) answers.get_cli_config = { codex: { current: null, providers: {} } };
let asked = 0;
answers.side_question = () => (asked++ ? new Promise(() => {}) : "Because of the **refund window**: a guest has 30 days to ask for one, and the link is the only way back to the order.\n\nThe length is in `confirm-order.ts`, as `LINK_DAYS`.");
answers.gh_login_get = { enabled: true, available: true, command: "gh auth token --hostname github.com", host: "api.github.com" };
answers.git_github_mine = {
  pulls: { partial: false, items: ([
    [128, "Guest checkout keeps the cart after a reload", "storefront", "asksReview", 1],
    [124, "Search: results while typing", "storefront", "checksFailed", 5],
    [57, "Offline mode for the catalogue", "mobile", "approved", 26],
    [51, "Move the backups to the new region", "infra", "draft", 50],
  ] as const).map(([number, title, repo, state, hours]) => ({ number, title, repo: `acme/${repo}`, state, url: `https://github.com/acme/${repo}/pull/${number}`, updatedAt: new Date(Date.now() - hours * 3600_000).toISOString() })) },
  issues: { partial: true, items: ([
    [131, "Prices without decimals in the summary", "storefront", 2],
    [60, "Crash when the phone rotates", "mobile", 30],
  ] as const).map(([number, title, repo, hours]) => ({ number, title, repo: `acme/${repo}`, url: `https://github.com/acme/${repo}/issues/${number}`, updatedAt: new Date(Date.now() - hours * 3600_000).toISOString() })) },
};
const engines = [
  { id: "claude", available: true, enabled: true, supportsImages: true, supportsEffort: true, permissions: [...permissions, "acceptEdits", "dontAsk"] },
  { id: "codex", available: true, enabled: true, supportsImages: true, supportsEffort: true, permissions },
  { id: "kimi", available: true, enabled: true, supportsImages: false, permissions },
];
const catalogs: Record<string, string[]> = {
  claude: ["Opus 5.6", "Sonnet 5.6", "Haiku 5.5"],
  codex: ["GPT-5.6 Sol", "GPT-5.6 Mini"],
  kimi: ["Kimi K3"],
};
const catalog = (engine: string) => ({
  authoritative: true,
  models: (catalogs[engine] ?? []).map((name) => ({ id: name.toLowerCase().replaceAll(" ", "-"), name, provider: engine })),
});
const mcp = (name: string, url: string | null, extra: object = {}) => ({
  id: `claude_user:${name}`, engine: "claude", name, source: "claude_user", scope: "user", workspaceFile: false, path: "/home/ada/.claude.json", format: "json",
  enabled: true, transport: url ? "http" : "stdio", command: url ? null : "npx", argsCount: url ? 0 : 2, url, envKeys: [], headerKeys: [], writable: true, readonlyReason: null,
  version: "1", entryVersion: "1", launchMode: "session", launchModeUnsupported: null, updatable: true, deletable: true, accessLevel: null, accessUnsupported: null, ...extra,
});
answers.mcp_inventory = {
  collectedAt: now,
  engines: ["claude", "codex", "kimi"].map((id) => ({
    id, available: true, support: "native", sources: [], runtime: { status: "no_session", reason: null, workspace: null, sessionId: null, collectedAt: null, entries: [] },
    config: { errors: [], entries: id !== "claude" ? [] : [
      mcp("linear", "https://mcp.linear.app/mcp", { accessLevel: "ask" }), mcp("notion", "https://mcp.notion.com/mcp"),
      mcp("sentry", "https://mcp.sentry.dev/mcp", { accessLevel: "read" }), mcp("postgres", null), mcp("stripe", "https://mcp.stripe.com", { enabled: false }),
    ] },
  })),
};
answers.mcp_probe = ({ request }: { request: { entryId: string } }) => {
  const name = request.entryId.split(":")[1];
  const toolDetails = [["search", "Finds what you ask for", true], ["read", "Reads one item", true], ["create", "Adds an item", false], ["update", "Changes an item", false]]
    .map(([tool, description, readOnly]) => ({ name: `${name}_${tool}`, description, readOnly }));
  return { status: name === "notion" ? "needs_auth" : "connected", message: null, tools: toolDetails.map((tool) => tool.name), toolCount: 4, toolDetails, serverName: name, protocolVersion: "2025-06-18", elapsedMs: 210 };
};
const demo = q.has("demo") ? (await import("./demo-data")).demo(now) : null;
Object.assign(answers, demo?.answers);
const callbacks = new Map<number, (event: unknown) => void>();
const listeners = new Map<string, number[]>();
answers["plugin:event|listen"] = ({ event, handler }: { event: string; handler: number }) => {
  listeners.set(event, [...(listeners.get(event) ?? []), handler]);
  return handler;
};
if (q.has("panels")) Object.assign(answers, (await import("./panels-data")).panelAnswers(now, (event, payload) => listeners.get(event)?.forEach((id) => callbacks.get(id)?.({ event, id, payload }))));
const right = demo ? (await import("./right-data")).rightData(now, (event, payload) => listeners.get(event)?.forEach((id) => callbacks.get(id)?.({ event, id, payload }))) : null;
Object.assign(answers, right?.answers);
let lastCallback = 0;
/** Git takes its time, as with a real remote. */
const SLOW = new Set(["git_push", "git_pull", "git_commit", "git_checkout", "git_delete_branch", "git_fetch"]);
Object.assign(window, {
  __TAURI_INTERNALS__: {
    // Lists answer empty, anything else null: no command reaches a system.
    invoke: async (cmd: string, args?: { engine?: string }) => (SLOW.has(cmd) && (await new Promise((done) => setTimeout(done, 900))), cmd === "list_engines" ? engines : cmd === "list_engine_models" ? catalog(args?.engine ?? "") : cmd in answers ? (typeof answers[cmd] === "function" ? (answers[cmd] as (args: unknown) => unknown)(args) : answers[cmd]) : /list|detect|branches/.test(cmd) ? [] : null),
    transformCallback: (callback: (event: unknown) => void) => {
      callbacks.set(++lastCallback, callback);
      return lastCallback;
    },
    unregisterCallback: () => {},
    metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main", windowLabel: "main" } },
    convertFileSrc: (path: string) => path,
  },
  __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener: () => {} },
});

const [{ createRoot }, { MemoryRouter }, { useChatStore }, { EMPTY_SESSION }, { sessionKey }, { useUsageLimitsStore }, { useReleaseNotesTabStore }, { AppShell }, { TasksWindow }, settingsModule] =
  await Promise.all([
    import("react-dom/client"),
    import("react-router-dom"),
    import("@thock/chat/features/chat/store"),
    import("@thock/chat/features/chat/store/stream"),
    import("@thock/chat/features/chat/store/persistence"),
    import("@thock/chat/features/chat/usage-limits"),
    import("@thock/workbench/features/update/notes-tab"),
    import("../../src/shell/AppShell"),
    import("../../src/features/tasks/TasksWindow"),
    import("@thock/settings/features/settings/SettingsPage"),
    import("../../src/index.css"),
    import("@thock/i18n"),
  ]);
const { setSingleUse } = await import("@thock/chat/features/chat/single-use");
const { newPastedText } = await import("@thock/chat/features/chat/pasted-text");
const { useCodexSignIn } = await import("@thock/chat/features/chat/codex-sign-in");
const { askSideQuestion } = await import("@thock/chat/features/chat/side-question");
const { raise } = await import("@thock/workbench/features/agent-requests");
const { openPanelPage } = await import("@thock/workbench/panel-page");
const { useMine } = await import("@thock/workbench/mine");

const workspace = (id: string, name: string, extra: object = {}) => ({
  id, name, path: `/home/ada/${name}`, lastOpenedAt: now, sortOrder: null, groupId: null, ...extra,
});
const workspaces = [
  workspace("w1", "storefront", { icon: "shopping-cart" }),
  workspace("w2", "mobile-app", { icon: "smartphone" }),
  workspace("w3", "infrastructure", { icon: "server" }),
  workspace("w4", "design-system", { icon: "palette" }),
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
/** A pull request opened from a chat of the demo, or the news of its checks. */
const openedPull = (sessionId: string, state: string) => {
  const url = "https://github.com/acme/storefront/pull/52";
  const { pulls } = answers.git_github_mine as { pulls: { items: unknown[] } };
  pulls.items = [{ number: 52, title: "Filter the stores by city", repo: "acme/storefront", state, url, updatedAt: new Date().toISOString() }, ...pulls.items.filter((each) => (each as { url: string }).url !== url)];
  useChatStore.setState((s) => ({ sessions: s.sessions.map((each) => (each.sessionId === sessionId ? { ...each, pullUrl: url } : each)) }));
  void useMine.getState().read();
};
if (demo) {
  const { pulls } = answers.git_github_mine as { pulls: { items: unknown[] } };
  for (const [number, state] of [[48, "approved"], [51, "checksFailed"]] as const) pulls.items.push({ number, title: "", repo: "acme/storefront", state, url: `https://github.com/acme/storefront/pull/${number}`, updatedAt: new Date(now).toISOString() });
  workspaces.splice(0, workspaces.length, ...demo.workspaces);
  Object.assign(answers, (await import("./right-data")).worktreeAnswers(workspaces, (event, payload) => listeners.get(event)?.forEach((id) => callbacks.get(id)?.({ event, id, payload })), openedPull));
  sessions.splice(0, sessions.length, ...demo.sessions);
}
// ?crowd what a sidebar looks like after months of work.
if (q.has("crowd")) {
  workspaces.push(workspace("w5", "docs-site", { icon: "book" }), workspace("w6", "scripts"));
  const subjects = ["the order emails", "product search", "the cart total", "refunds", "the login page", "image sizes", "the sitemap", "stock levels", "the invoice layout", "webhooks", "the returns form", "address checks", "the footer", "rate limits", "currency rounding", "the empty states", "the coupon field", "slow queries", "the admin table", "push notifications"];
  const verbs = ["Fix", "Speed up", "Review", "Write tests for", "Find out why it fails:", "Move", "Rename", "Clean up"];
  workspaces.forEach((w, p) => {
    const many = [34, 26, 21, 18, 15, 6][p] ?? 0;
    for (let i = 0; i < many; i++) {
      const hours = 6 + p * 3 + i * i * 1.7;
      sessions.push(session(i % 3 ? "claude" : "codex", `${w.id}-${i}`, w.name, `${verbs[(i + p) % verbs.length]} ${subjects[(i * 7 + p) % subjects.length]}`, hours, { pinned: p === 0 && i === 9 }));
    }
  });
}
// ?new: a conversation that has not started yet (every engine can be picked).
const active = { engine: "claude", sessionId: q.has("new") ? null : "s1", workspacePath: "/home/ada/storefront" };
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

if (demo) messages.splice(0, messages.length, ...(demo.messagesOf.get("s1") as typeof messages));
// ?files a reply that read and edited files, ?long forty more exchanges.
if (q.has("files")) {
  const tool = (seq: number, text: string, path: string, args: object, result = "ok") => ({ ...message(seq, "tool", text), kind: "tool", path, args, result });
  messages.push(
    message(5, "user", "Show the order number on the expired link page"),
    tool(6, "Read", "/home/ada/storefront/src/checkout/ExpiredLink.tsx", { file_path: "/home/ada/storefront/src/checkout/ExpiredLink.tsx" }),
    tool(7, "Read", "/home/ada/storefront/src/orders/confirm-order.ts", { file_path: "/home/ada/storefront/src/orders/confirm-order.ts" }),
    tool(8, "Edit", "/home/ada/storefront/src/checkout/ExpiredLink.tsx", { file_path: "/home/ada/storefront/src/checkout/ExpiredLink.tsx", old_string: "return <Notice title=\"Expired\" />;", new_string: "return (\n  <Notice title=\"Expired\">\n    Order {order.number}\n  </Notice>\n);" }),
    tool(9, "Write", "/home/ada/storefront/src/orders/orders.test.ts", { file_path: "/home/ada/storefront/src/orders/orders.test.ts", content: "test(1)\ntest(2)\n" }),
    message(10, "assistant", "The page now shows the order number. The change is in `src/checkout/ExpiredLink.tsx`, and [orders.test.ts](src/orders/orders.test.ts:12) covers the old orders without an email.\n\nThe text comes from `src/orders/confirm-order.ts`, which I did not change."),
  );
}
if (q.has("long")) for (let i = 0; i < 40; i++) messages.push(message(20 + i * 2, "user", `Question ${i}`), message(21 + i * 2, "assistant", `Answer ${i}. ${"The order keeps its number and the page asks for the address again. ".repeat(12)}`));

const live = q.get("thread") === "live";
const tasks: Record<string, object> = {};
const agentSteps: Record<string, object[]> = {};
if (q.has("thread")) {
  const root = "/home/ada/storefront/";
  const at = (seq: number) => new Date(now - (28 - seq) * 9_000).toISOString();
  const say = (seq: number, role: string, text: string) => ({ seq, role, text, ts: at(seq) });
  const tool = (seq: number, text: string, args: object, result?: unknown, path?: string) => ({ ...say(seq, "tool", text), path: path && root + path, args, result });
  const agent = (seq: number, id: string, description: string, prompt: string, result?: string) =>
    ({ ...tool(seq, "Task", { description, prompt, subagent_type: "general-purpose" }, result), toolCallId: id });
  messages.splice(0, messages.length, ...([
    say(1, "user", "Some guests get the confirmation email twice. Find out why and fix it."),
    say(2, "thinking", "Two emails mean two events, or one event handled twice. The queue retries when a handler takes longer than its lease."),
    say(3, "assistant", "First I look at who sends the email, and when."),
    tool(4, "Grep", { pattern: "sendConfirmation" }, "3 files", "src"),
    tool(5, "Read", { file_path: root + "src/orders/confirm-order.ts" }, "export async function confirmOrder", "src/orders/confirm-order.ts"),
    say(6, "assistant", "The handler can run twice for the same order. I check it from two sides at once."),
    agent(7, "call-a", "Read the queue settings", "Find how long a job may take before the queue gives it to someone else, and how often it retries.", live ? undefined : "The lease is **10 seconds**; the email provider answers in up to 14."),
    agent(8, "call-b", "Look for double sends in the logs", "Count the orders of the last week with more than one confirmation email.", live ? undefined : "37 orders out of 4,120, all with a slow answer of the provider."),
    say(9, "assistant", "The queue gives the job to a second worker while the first still waits. I make sending safe to repeat."),
    tool(10, "Edit", { file_path: root + "src/orders/confirm-order.ts", old_string: "await sendConfirmation(order);", new_string: "if (!(await claimConfirmation(order.id))) return;\nawait sendConfirmation(order);" }, "ok", "src/orders/confirm-order.ts"),
    tool(11, "Write", { file_path: root + "src/orders/confirm-order.test.ts", content: "test(1)\ntest(2)\ntest(3)\n" }, "ok", "src/orders/confirm-order.test.ts"),
    say(12, "assistant", "Now the tests, with the new case."),
    tool(13, "Bash", { command: "pnpm vitest run src/orders", description: "Run the order tests" }, live ? undefined : { stdout: "Test Files  6 passed (6)\n     Tests  41 passed (41)", stderr: "" }),
    ...(live ? [] : [
      say(14, "assistant", [
        "Guests get one email now, even when the provider is slow.",
        "",
        "**Why it happened.** The queue waits 10 seconds for a job, the email provider sometimes takes 14. After 10 seconds the queue gave the same order to a second worker, which sent the email again. It hit 37 orders last week.",
        "",
        "**What changed**",
        "",
        "- `confirm-order.ts` notes that an order has its email *before* it sends it, so a second worker stops there.",
        "- If sending fails the note goes away and the retry works as before.",
        "",
        "The 41 order tests pass, three of them new. I did not touch the 10 seconds: a longer wait would only hide the problem.",
      ].join("\n")),
      say(15, "user", "Great. And the 37 people from last week?"),
      say(16, "assistant", "They only got the same email twice: one order, one payment. I would not write to them."),
    ]),
  ] as typeof messages));
  const run = { runId: "run-1", type: "agent", model: "claude-sonnet-5-6" };
  tasks.a = { ...run, id: "a", toolCallId: "call-a", label: "Read the queue settings", prompt: "Find how long a job may take before the queue gives it to someone else, and how often it retries.", status: "completed", startedAt: now - 90_000, durationMs: 38_000, tokens: 21_400, summary: "The lease is **10 seconds**; the email provider answers in up to 14." };
  tasks.b = { ...run, id: "b", toolCallId: "call-b", label: "Look for double sends in the logs", prompt: "Count the orders of the last week with more than one confirmation email.", status: live ? "running" : "completed", activity: "Counting the orders of Tuesday", startedAt: now - 80_000, durationMs: 71_000, tokens: 48_900, summary: "37 orders out of 4,120, all with a slow answer of the provider." };
  tasks.c = { runId: "run-1", id: "c", type: "shell", background: true, label: "pnpm dev", status: "running", startedAt: now - 300_000, hasOutput: true };
  answers.task_output = "  VITE v6.4  ready in 412 ms\n\n  Local:   http://localhost:5173/\n12:04:11 [vite] page reload src/orders/confirm-order.ts";
  agentSteps["call-b"] = [
    { type: "text", text: "I group the mail log by order number." },
    { type: "tool", id: "x1", name: "Bash", args: { command: "rg 'confirmation sent' logs/ --count" }, output: "4157" },
    { type: "tool", id: "x2", name: "Read", path: root + "logs/mail.log", args: { file_path: root + "logs/mail.log" }, output: "…" },
    { type: "text", text: "4,157 emails for 4,120 orders. I look at the 37 that are left." },
    { type: "tool", id: "x3", name: "Bash", args: { command: "node scripts/by-order.mjs --more-than 1" } },
  ];
}
const [{ useTerminalStore }, { useSites }, { terminalSession }] = await Promise.all([import("@thock/terminal/features/terminal/store"), import("@thock/workbench/features/site/store"), import("@thock/terminal/features/terminal/blocks/session")]);
// ?css=<url> adds a stylesheet after the app's own (design proposals).
if (q.get("css")) { const l = document.createElement("link"); l.rel = "stylesheet"; l.href = q.get("css")!; document.head.append(l); }
useChatStore.setState({ init: async () => {} } as never);
if (demo) {
  // The start is not run here; only the events of a chat sent in the demo are.
  const { handleEngineEvents } = await import("../../../../packages/chat/src/features/chat/store/engine-events");
  const { upsertSessionMetaInto } = await import("../../../../packages/chat/src/features/chat/store/engine-events");
  const nothing = () => undefined;
  void (await import("@thock/ipc/events")).listenEngineEvents((events) => handleEngineEvents(events, {
    set: useChatStore.setState, get: useChatStore.getState, upsertSessionMeta: (meta: never) => upsertSessionMetaInto(useChatStore.setState as never, meta),
    drainQueue: nothing, resumeAfterLimit: nothing, markUnseenIfBackground: nothing, refreshSessionUsage: nothing, refreshSubagentStatus: nothing, cancelSubagentStatusRefresh: nothing, turnSettled: nothing,
  } as never));
}
// App starts the keyboard shortcuts in the real app.
(await import("@thock/workbench/features/shortcuts/runtime")).startShortcutRuntime();
createRoot(document.getElementById("root")!).render(
  <MemoryRouter initialEntries={[q.get("route") ?? "/"]}>
    {q.has("bar") ? <TasksWindow /> : <AppShell />}
    {q.get("route")?.startsWith("/settings") && <settingsModule.default />}
  </MemoryRouter>,
);
// ?branch=… opens the window of that branch.
if (q.get("branch")) {
  const wait = setInterval(() => {
    const row = [...document.querySelectorAll<HTMLElement>("[data-git-row]")].find((each) => each.textContent?.includes(q.get("branch")!));
    if (row) { clearInterval(wait); row.click(); }
  }, 300);
}
if (q.get("panel")) openPanelPage(q.get("panel") as Parameters<typeof openPanelPage>[0]);
setTimeout(() => {
  useChatStore.setState({
    engines,
    active,
    openTabs: [active, { engine: "codex", sessionId: "s2", workspacePath: "/home/ada/storefront" }],
    workspaces,
    sessions,
    unseen: { ...(demo ? Object.fromEntries(demo.unread.map((chat) => [`${chat.engine}/${chat.sessionId}`, true])) : { "claude/s3": true }), ...(q.has("crowd") && { "claude/w3-1": true }) },
    streamingByKey: { ...(live && { [sessionKey(active.engine, active.sessionId, active.workspacePath)]: true }), [sessionKey("codex", "s2", "/home/ada/storefront")]: true },
    bySession: {
      ...Object.fromEntries((demo?.sessions ?? []).map((chat) => [sessionKey(chat.engine, chat.sessionId, chat.workspacePath),
        { ...EMPTY_SESSION, messages: demo!.messagesOf.get(chat.sessionId), streaming: demo!.working.some(({ sessionId }) => sessionId === chat.sessionId) }])),
      [sessionKey(active.engine, active.sessionId, active.workspacePath)]: {
        ...EMPTY_SESSION, messages, tasks, agentSteps, streaming: live, turnStartedAt: live ? now - 134_000 : null, usage: { input_tokens: 62_000, output_tokens: 1_800, model_context_window: 200_000 },
      },
    },
    actionError: null,
  } as never);
  if (right) {
    void useMine.getState().read();
    useTerminalStore.setState(right.terminals);
    // Their shells answer already, so each tab has the name of its command.
    for (const [folder, tabs] of Object.entries(right.terminals.tabsByWorkspace)) for (const { id } of tabs) terminalSession(id, folder);
    useSites.setState({ byProject: right.sites });
  }
  useUsageLimitsStore.setState({
    byEngine: {
      claude: {
        engine: "claude", receivedAt: now,
        windows: [
          { id: "five_hour", usedPercent: q.has("out") ? 100 : 34, resetsAt: (now + 2.4 * HOUR) / 1000 },
          { id: "seven_day", usedPercent: 58, resetsAt: (now + 70 * HOUR) / 1000 },
        ],
      },
      codex: {
        engine: "codex", receivedAt: now,
        windows: [
          { id: "codex:codex:300", usedPercent: 12, resetsAt: (now + 4 * HOUR) / 1000 },
          { id: "codex:codex:10080", usedPercent: 83, resetsAt: (now + 50 * HOUR) / 1000 },
        ],
      },
      kimi: { engine: "kimi", receivedAt: now, windows: [{ id: "seven_day", usedPercent: 100, resetsAt: (now + 90 * HOUR) / 1000 }] },
    },
  });
  if (q.get("notes")) useReleaseNotesTabStore.getState().announceNewVersion(q.get("notes")!);
  else if (q.has("notes")) useReleaseNotesTabStore.getState().openTab();
  // Folds the list on a wide window, opens it as a drawer on a narrow one.
  if (q.has("rail") || q.has("drawer")) document.querySelector<HTMLElement>('button[aria-label*="sidebar" i], button[aria-label*="barra laterale" i]')?.click();
  const key = sessionKey(active.engine, active.sessionId, active.workspacePath);
  if (q.has("grow")) {
    let line = 0;
    const timer = setInterval(() => {
      if (++line === 60) clearInterval(timer);
      const text = Array.from({ length: line }, (_, i) => `Line ${i + 1}. The queue gives the job to a second worker while the first still waits, so the same email leaves twice.`).join("\n\n");
      useChatStore.setState((s) => ({ bySession: { ...s.bySession, [key]: { ...s.bySession[key], messages: [...messages, { seq: 14, role: "assistant", text, ts: null }] } } }) as never);
    }, 50);
  }
  if (q.has("out")) {
    useChatStore.getState().queueMessage("Then add the same link to the invoice email", [], active, now + 2.4 * HOUR);
    useChatStore.getState().setDraft(key, "Write the text of the expired link page");
  }
  // ?queue three messages that wait, one with a file (with ?draft, a fourth being written).
  if (q.has("queue")) {
    const store = useChatStore.getState();
    ["Then add the same link to the invoice email", "Check that the page reads well on a phone, and that the button is not cut", "Write the note for the release"]
      .forEach((text) => store.queueMessage(text, [], active, undefined, "queue"));
    if (q.has("draft")) store.setDraft(key, "And tell Ada when it is ready");
  }
  if (q.has("asks")) {
    const here = active.workspacePath;
    const wanted = ({
      file: { kind: "file", path: "/home/ada/reports/orders-2026.html", publish: true },
      show: { kind: "show", what: "file", name: "/home/ada/storefront/src/checkout/ExpiredLink.tsx" },
    } as const)[q.get("asks") as "file"] ?? ({ kind: "switch", off: "read" } as const);
    if (q.get("asks") !== "site") raise(here, wanted, { yes: () => {} });
    raise(here, { kind: "site", site: "https://shop.example", uses: true }, { yes: () => {} });
  }
  if (q.has("permit")) {
    const codex = { engine: "codex", sessionId: "s2", workspacePath: active.workspacePath };
    const codexKey = sessionKey(codex.engine, codex.sessionId, codex.workspacePath);
    const permission = { toolName: "shell", input: { command: "pnpm db:migrate --name guest_orders", cwd: "/home/ada/storefront", reason: "The new column has to exist before the tests can run." } };
    const asked = { ...message(3, "assistant", "shell"), role: "question", question: { runId: "run-2", requestId: "4", questions: [], status: "pending", permission } };
    useChatStore.setState((s) => ({ active: codex, activeEngine: "codex", openTabs: [codex], bySession: { ...s.bySession, [codexKey]: { ...EMPTY_SESSION, streaming: true, turnStartedAt: now - 42_000, messages: [...messages.slice(0, 1), message(2, "assistant", "The code is ready. The database needs a new column before I can run the tests."), asked] } } }) as never);
  }
  if (q.has("codex")) {
    if (!q.get("route")) {
      const codex = { engine: "codex", sessionId: "s2", workspacePath: active.workspacePath };
      const codexKey = sessionKey(codex.engine, codex.sessionId, codex.workspacePath);
      useChatStore.setState((s) => ({ active: codex, activeEngine: "codex", openTabs: [codex], bySession: { ...s.bySession, [codexKey]: { ...EMPTY_SESSION, messages: messages.slice(0, 1), error: "AuthRequired: unexpected status 401 Unauthorized: Missing bearer or basic authentication in header" } } }) as never);
    }
    const url = "https://auth.example/authorize";
    const phase = ({
      waiting: { name: "waiting", jobId: "j", url, code: null }, code: { name: "waiting", jobId: "j", url, code: "ABCD-12345" },
      done: { name: "done" }, failed: { name: "failed", reason: "The sign-in was not completed in time.", deviceCode: false },
    } as Record<string, never>)[q.get("codex")!];
    if (phase) setTimeout(() => useCodexSignIn.setState({ phase, account: { kind: "chatgpt", plan: "plus", needsOpenai: true } }), 600);
  }
  // ?btw two questions aside, one still waiting (?btw=one: only the answer).
  if (q.has("btw")) {
    void askSideQuestion(active, "Why does the link last 30 days?").then(() => q.get("btw") !== "one" && askSideQuestion(active, "And if it expires?"));
  }
  // ?sheet a blank sheet with values in it (?sheet=empty: nothing yet).
  if (q.has("sheet")) {
    void import("@thock/files/features/files/store").then(({ useFilesStore }) => {
      useFilesStore.getState().newSheet();
      const path = useFilesStore.getState().openFiles.at(-1)!;
      if (q.get("sheet") !== "empty") useFilesStore.getState().setDraft(path, "Order totals, October\n\n1042\t118.40\n1043\t62.00\n1044\t240.15\n1045\t18.90\n");
    });
  }
  // ?single a single-use chat (with ?new: one not started).
  if (q.has("single")) {
    setSingleUse(key, true);
    if (q.has("new")) useChatStore.setState((s) => ({ bySession: Object.fromEntries(Object.entries(s.bySession).filter(([id]) => id !== key)) }));
  }
  // ?cited a sent message that cites two chats.
  if (q.has("cited")) {
    const cited = (id: string, name: string, text: string) =>
      `<pasted_text id="${id}" lines="1" kind="chat" chat="codex/${id}" project="/home/ada/storefront" name="${name}">\n${text}\n</pasted_text id="${id}">`;
    const text = ["Do it like in [Faster product search], then check [Translate the order emails].", cited("c1", "Faster product search", "Invented."), cited("c2", "Translate the order emails", "Invented.")].join("\n\n");
    useChatStore.setState((s) => ({ bySession: { ...s.bySession, [key]: { ...s.bySession[key], messages: [...messages, message(5, "user", text)] } } }) as never);
  }
  if (q.has("paste")) {
    const log = Array.from({ length: 214 }, (_, i) => `12:04:${String(i % 60).padStart(2, "0")} checkout step ${i} ok`).join("\n");
    useChatStore.getState().setComposerAttachments(key, { images: [], previews: {}, error: null, texts: [newPastedText(log)] });
  }
  if (q.has("context") || q.has("map") || q.has("fresh")) {
    setTimeout(() => {
      document.querySelector<HTMLElement>('[aria-label^="Context window"], [aria-label^="Finestra di contesto"]')?.click();
      setTimeout(() => document.querySelector<HTMLElement>(q.has("map") ? "[data-testid=context-manage]" : q.has("fresh") ? "[data-testid=fresh-start]" : "none")?.click(), 400);
    }, 600);
  }
  q.get("click")?.split("|").forEach((name, i) => {
    setTimeout(() => {
      const buttons = [...document.querySelectorAll<HTMLElement>("button, [role=tab], [role=radio]")];
      const named = (b: HTMLElement) => [b.getAttribute("aria-label"), b.title, b.textContent].some((text) => text?.trim().startsWith(name));
      buttons.find(named)?.click();
    }, 700 + i * 500);
  });
  if (q.has("limits")) {
    setTimeout(() => document.querySelector<HTMLElement>('[data-limits-meter]')?.click(), 600);
  }
}, 400);
