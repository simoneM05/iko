// The invented life behind ?demo of release-shots: what the app looks like in
// daily use, with every state of a chat and pages that answer when used. It
// also runs outside the dev server (demo.config.ts). Nothing of a real account.
type Answer = (args: never) => unknown;
type Issue = { number: number; closed: boolean; title: string; labels: { name: string; color: string }[]; assignees: string[]; issueType: string | null; blockedBy: number[]; parent: number | null };

const HOUR = 3600_000;
const REPO = "https://github.com/acme/storefront";
const COLORS: Record<string, string> = { orders: "1d76db", search: "0e8a16", email: "d4c5f9", phone: "fbca04" };

export function demo(now: number) {
  const home = (name: string) => `/home/ada/${name}`;
  const workspace = (id: string, name: string, icon: string, extra: object = {}) => ({ id, name, path: home(name), icon, lastOpenedAt: now, sortOrder: null, groupId: null, ...extra });
  const workspaces = [
    workspace("w1", "storefront", "shopping-cart"),
    workspace("w2", "mobile-app", "smartphone"),
    workspace("w3", "infrastructure", "server"),
    workspace("w4", "email-link", "shopping-cart", { path: "/home/ada/worktrees/email-link", kind: "worktree", parentId: "w1", meta: { worktree: { branch: "fix/email-link", repoRoot: home("storefront") } } }),
  ];
  const pull = (n: number) => ({ pullUrl: `${REPO}/pull/${n}` });
  const about = (n: number) => ({ issueUrl: `${REPO}/issues/${n}` });
  // engine, id, folder, title, hours ago, what it is linked to, state, last words
  const chats: [string, string, string, string, number, object, "" | "working" | "waiting" | "unread", string, string][] = [
    ["claude", "s1", home("storefront"), "Order without an account", 0.1, { ...about(42), ...pull(48) }, "", "", ""],
    ["codex", "s2", home("storefront"), "Faster product search", 0.3, about(37), "working", "Search takes almost a second: find out why.", "I'll measure where the time goes first, then try an index on name and brand."],
    ["gemini", "s3", home("mobile-app"), "Photos that turn by themselves", 0.6, {}, "waiting", "Photos from the phone arrive rotated.", "I found the cause. Reading the orientation needs one more library."],
    ["opencode", "s4", "/home/ada/worktrees/email-link", "Expired link in the emails", 1.5, { ...about(45), ...pull(51) }, "unread", "The link in the emails expires too soon.", "It now lasts 30 days and, once expired, the page sends a new one."],
    ["claude", "s5", home("infrastructure"), "Nightly backups in another region", 3, {}, "", "Bring the backups to a second region.", "The backups start at two in the morning and only warn when something is wrong."],
    ["codex", "s6", home("mobile-app"), "Saved lists while offline", 25, {}, "", "The lists must open offline too.", "They open at once from the phone and update when the network is back."],
    ["claude", "s7", home("storefront"), "Wrong total with two discounts", 28, { ...about(39), ...pull(46) }, "", "With two discounts the total is wrong.", "Discounts now apply one after the other, in the right order."],
    ["pi", "s8", home("infrastructure"), "Certificates about to expire", 75, {}, "", "Which certificates expire soon?", "Two by March: I listed them with their dates."],
    ["kimi", "s9", home("storefront"), "Translate the order emails", 98, about(33), "", "Translate the order emails.", "All seven are translated, in the same tone."],
    ["claude", "s10", home("mobile-app"), "Crash with the camera", 170, {}, "", "The app closes if I deny the camera.", "It now explains why it needs it and lets you pick a photo."],
  ];
  const sessions = chats.map(([engine, sessionId, workspacePath, title, hours, links]) => ({
    engine, sessionId, workspacePath, filePath: "", fileSize: 1, fileMtimeMs: 0, title, preview: title, createdAt: now - (hours + 1) * HOUR, updatedAt: now - hours * HOUR,
    messageCount: 4, pinned: sessionId === "s1", customTitle: null, ...links,
  }));
  const say = (seq: number, role: string, text: string, kind = "text") => ({ seq, role, text, kind, ts: new Date(now - (10 - seq) * 60_000).toISOString() });
  const messagesOf = new Map<string, object[]>(chats.map(([, id, , , , , state, asked, answered]) => [id, [
    say(1, "user", asked), say(2, "assistant", answered),
    ...(state === "waiting" ? [{ ...say(3, "question", "shell"), question: { runId: "r3", requestId: "1", questions: [], status: "pending", permission: { toolName: "shell", input: { command: "pnpm add exif-reader", cwd: home("mobile-app"), reason: "Reads the orientation written in the photo." } } } }] : []),
  ]]));
  messagesOf.set("s1", [
    say(1, "user", "Buyers must be able to order without creating an account. Those who have one keep their history."),
    say(2, "assistant", ["An order can now have no user: an email address is enough.", "", "- `Order.userId` can be empty, with a migration for the existing orders.", "- The link in the confirmation email opens without signing in, for 30 days.", "- Those who sign up later with the same address find their orders.", "", "| Check | Result |", "| --- | --- |", "| Tests | 214 passed |", "| Order with an account | as before |", "| Order without an account | works |"].join("\n")),
    say(3, "user", "And after 30 days the link stops working?"),
    say(4, "assistant", "Yes. The page asks for the email address and sends a new link; the old one stays off."),
  ]);

  // An agent that makes a worktree by itself and goes on in it.
  const ran = (seq: number, command: string, result: string) => ({ ...say(seq, "tool", command, "tool"), args: { command }, result });
  messagesOf.set("s2", [
    say(1, "user", "Search takes almost a second: find out why."),
    say(2, "assistant", "I'll work in a separate copy, so your changes stay as they are."),
    ran(3, "git worktree add -b perf/search-index ../worktrees/search-index main", "Preparing worktree (new branch 'perf/search-index')\n"),
    ran(4, "cd /home/ada/worktrees/search-index && pnpm test search", "12 passed\n"),
    say(5, "assistant", "I'll measure where the time goes first, then try an index on name and brand."),
  ]);

  const issue = (number: number, title: string, area: string, issueType: string, extra: object = {}) => ({
    number, title, url: `${REPO}/issues/${number}`, closed: false, labels: [{ name: area, color: COLORS[area] }], assignees: [] as string[], comments: 0,
    createdAt: new Date(now - (60 - number) * 40 * HOUR).toISOString(), updatedAt: new Date(now - (60 - number) * 5 * HOUR).toISOString(),
    parent: null, blockedBy: [] as number[], subTotal: 0, subDone: 0, issueType, ...extra,
  });
  const issues: Issue[] = [
    issue(42, "Order without creating an account", "orders", "Feature", { assignees: ["ada"], comments: 3 }),
    issue(37, "Search takes almost a second", "search", "Bug", { assignees: ["luca"], comments: 1 }),
    issue(45, "The link in the emails expires too soon", "email", "Bug", { assignees: ["ada"] }),
    issue(50, "Show prices without decimals in the summary", "orders", "Task"),
    issue(52, "Notify when a product is back in stock", "email", "Feature", { comments: 2 }),
    issue(54, "The cart is cut off on small phones", "phone", "Bug"),
    issue(49, "Pay with one tap", "orders", "Feature", { blockedBy: [42], comments: 4 }),
    issue(53, "Keep the filters after opening a product", "search", "Feature", { blockedBy: [37] }),
    issue(39, "Wrong total with two discounts", "orders", "Bug", { closed: true, assignees: ["ada"] }),
    issue(33, "Translate the order emails", "email", "Task", { closed: true }),
  ];
  const comments = new Map<number, object[]>([[42, [{ author: "luca", createdAt: new Date(now - 30 * HOUR).toISOString(), body: "Those who sign up later must find the orders they already made." }]]]);
  const issueOf = (number: number) => issues.find((one) => one.number === number)!;

  const day = (add: number) => new Date(now + add * 24 * HOUR).toLocaleDateString("sv");
  const task = (id: number, text: string, dueDay: string | null, dueTime: string | null = null, extra: object = {}) =>
    ({ id, text, notes: "", dueDay, dueTime, remindBefore: dueTime ? 10 : null, issue: null, createdAt: now, doneAt: null as number | null, notifiedAt: null, ...extra });
  let tasks = [
    task(1, "Answer Ada about the refund", day(-1)), task(2, "Try an order without an account", day(0), "23:30", { notes: "From the phone too." }),
    task(3, "Read the order emails again", day(0)), task(4, "Choose the new icon", day(1), "10:00"), task(5, "Call the courier", day(1)),
    task(6, "Clean up the old backups", null), task(7, "Read the Tailwind guide", null), task(8, "Move the nightly backups", day(0), null, { doneAt: now - HOUR }),
  ];

  const target = (id: string, label: string) => ({ id, label, path: `/home/ada/.${id}/skills`, readonly: false, available: true });
  const targets = [target("claude", "Claude Code"), target("codex", "Codex"), target("opencode", "OpenCode"), target("pi", "Pi")];
  let skills = ([
    ["review", "Reads the changes again and reports only real problems.", ["claude", "codex"]], ["test", "Writes the test first, then the code that makes it pass.", ["claude"]],
    ["release-notes", "Tells what changed in plain words.", ["claude", "opencode"]], ["research", "Searches the official sources and reports the links.", ["claude", "codex", "pi"]],
    ["charts", "Picks the right chart for the numbers it gets.", []],
  ] as [string, string, string[]][]).map(([name, description, on]) => ({
    id: name, key: name, name, description, directory: name, readmeUrl: null, repoOwner: null, repoName: null, repoBranch: null, installedAt: now, managed: true, sourceKind: "managed", readonly: false,
    targets: on, targetStates: Object.fromEntries(targets.map(({ id }) => [id, on.includes(id) ? "synced" : "off"])),
  }));
  const hub: Record<string, () => unknown> = {
    installed: () => ({ targets, skills, generatedAt: now }),
    arriving: () => ({ available: true, error: null, usage: { review: { count: 31, lastUsedAt: now - HOUR }, test: { count: 12, lastUsedAt: now - 30 * HOUR } }, off: [], account: null, plugins: [],
      bundled: { on: true, skills: [["docx", "Word documents"], ["pdf", "Reads and writes PDFs"], ["xlsx", "Spreadsheets"]].map(([name, description]) => ({ name, description, directory: name })) } }),
    updates: () => ({ updates: {}, checkedAt: now, cached: false }),
    skill_content: () => ({ directory: "", path: "", markdown: "# How it works\n\nReads the project first, then proposes.\n", truncated: false }),
  };

  const page = (name: string, title: string, session: string, project: string, hours: number) => ({
    path: `${home(project)}/${name}.html`, name: `${name}.html`, title, session, workspace: home(project), createdAt: now - hours * HOUR, updatedAt: now - hours * HOUR,
    versions: [{ n: 1, at: now - hours * HOUR }], current: 1, hasScripts: false, made: true, placeholder: false, missing: false, publishedUrl: null,
  });

  const pages = [page("order-summary", "Order summary", "claude/s1", "storefront", 2), page("search-times", "Search times", "codex/s2", "storefront", 5), page("backup-map", "Backup map", "claude/s5", "infrastructure", 30)];
  const answers: Record<string, unknown> = {
    git_heads: Object.fromEntries([["storefront", "feat/checkout"], ["mobile-app", "main"], ["infrastructure", "main"]].map(([name, branch]) => [home(name), branch])),
    usage_session_total: [],
    artifact_list: pages,
    artifact_track: (({ path }) => pages.find((item) => item.path === path)) as (args: { path: string }) => unknown as Answer,
    git_github_issues: () => ({ repo: "acme/storefront", issues: structuredClone(issues), relations: true, openTotal: null, openPartial: false, openMore: false }),
    git_github_issue_search: [],
    git_github_issue: (({ number }) => ({
      number, author: "ada", createdAt: new Date(now - 90 * HOUR).toISOString(), comments: comments.get(number) ?? [],
      body: "Today buyers stop when we ask them to sign up.\n\n## What is needed\n- An email address is enough\n- The link in the email opens the order\n- Those with an account notice no difference",
    })) as (args: { number: number }) => unknown as Answer,
    git_github_issue_update: ((({ number, update }: { number: number; update: { title?: string; state?: string; labels?: string[]; assignees?: string[]; issueType?: string } }) => {
      const one = issueOf(number);
      if (update.title) one.title = update.title;
      if (update.state) one.closed = update.state === "closed";
      if (update.labels) one.labels = update.labels.map((name) => ({ name, color: COLORS[name] ?? "cccccc" }));
      if (update.assignees) one.assignees = update.assignees;
      if (update.issueType !== undefined) one.issueType = update.issueType || null;
      return null;
    }) as Answer),
    git_github_issue_comment: ((({ number, body }: { number: number; body: string }) => (comments.set(number, [...(comments.get(number) ?? []), { author: "ada", createdAt: new Date().toISOString(), body }]), null)) as Answer),
    git_github_issue_relation: ((({ number, change }: { number: number; change: { kind: string; other: number } }) => {
      const one = issueOf(number);
      if (change.kind === "addBlocker") one.blockedBy.push(change.other);
      if (change.kind === "removeBlocker") one.blockedBy = one.blockedBy.filter((other) => other !== change.other);
      if (change.kind === "setParent") one.parent = change.other;
      if (change.kind === "removeParent") one.parent = null;
      return null;
    }) as Answer),
    git_github_choices: { labels: Object.entries(COLORS).map(([name, color]) => ({ name, color })), types: ["Task", "Bug", "Feature"], people: ["ada", "luca", "mia"] },
    tasks_list: () => structuredClone(tasks),
    tasks_add: ((({ input }: { input: object }) => {
      const added = { ...task(Math.max(0, ...tasks.map(({ id }) => id)) + 1, "", null), ...input };
      tasks.push(added);
      return added;
    }) as Answer),
    tasks_update: ((({ id, input }: { id: number; input: object }) => (tasks = tasks.map((one) => (one.id === id ? { ...one, ...input } : one))).find((one) => one.id === id)) as Answer),
    tasks_set_done: ((({ id, done }: { id: number; done: boolean }) => ((tasks = tasks.map((one) => (one.id === id ? { ...one, doneAt: done ? Date.now() : null } : one))), null)) as Answer),
    tasks_remove: ((({ id }: { id: number }) => ((tasks = tasks.filter((one) => one.id !== id)), null)) as Answer),
    tasks_restore: ((({ task: back }: { task: (typeof tasks)[number] }) => (tasks.push(back), null)) as Answer),
    tasks_claim_due: [],
    skills_hub_query: ((({ mode }: { mode: string }) => hub[mode]?.() ?? null) as Answer),
    skills_hub_mutate: ((({ action, payload }: { action: string; payload: { id?: string; targets?: string[] } }) => {
      if (action === "set_targets") skills = skills.map((one) => (one.id === payload.id ? { ...one, targets: payload.targets!, targetStates: Object.fromEntries(targets.map(({ id }) => [id, payload.targets!.includes(id) ? "synced" : "off"])) } : one));
      return { ok: true };
    }) as Answer),
  };
  const by = (state: string) => chats.filter((chat) => chat[6] === state).map(([engine, id, folder]) => ({ engine, sessionId: id, workspacePath: folder }));
  return { answers, workspaces, sessions, messagesOf, working: by("working"), unread: by("unread") };
}
