// The invented project behind ?panels of release-shots: files, changes and
// history for the top-right panels. No backend, no real account.
const ROOT = "/home/ada/storefront";
const worktree = (path: string, branch: string | null, isMain = false) => ({ path, branch, head: "4be1c0d2f7a9", isMain, locked: false, prunable: false });
const worktrees = [worktree(ROOT, "guest-checkout", true), worktree("/home/ada/worktrees/fix-email", "fix/email-links"), worktree("/home/ada/worktrees/try-queue", null)];
const ORDER = `import { db } from "../db";
import { expired } from "../email/link";
import type { Cart, User } from "../types";

const DAYS = 30;

// An order may have no user: an email address is enough.
export async function createOrder(
  user: User | null,
  email: string,
  cart: Cart,
) {
  if (!user && !email) throw new Error("Missing email");

  const lines = cart.lines.filter((line) => line.count > 0);
  if (lines.length === 0) throw new Error("Empty cart");

  return db.orders.create({
    userId: user?.id ?? null,
    email: user?.email ?? email,
    lines,
    linkUntil: inDays(DAYS),
  });
}

export async function readOrder(key: string) {
  const order = await db.orders.find({ key });
  if (!order) return null;
  if (expired(order.linkUntil)) return { state: "expired" };
  return { state: "ok", order };
}
`;
const FILES: Record<string, string> = {
  "db/schema.sql": "create table orders (id uuid primary key, user_id uuid, email text not null);\n",
  "src/checkout/order.ts": ORDER,
  "src/checkout/Confirm.tsx": "export function Confirm({ order }) {\n  if (expired(order.link)) return <AskEmail />;\n  return <Receipt order={order} />;\n}\n",
  "src/checkout/Cart.tsx": "export function Cart() { return null; }\n",
  "src/email/link.ts": "export const link = (key: string) => `/o/${key}`;\n",
  "src/email/confirm.html": "<p>The link works for 30 days.</p>\n",
  "src/search.ts": "import { db } from \"./db\";\n\nexport const search = (text: string) =>\n  db.products.find({ name: { like: `%${text}%` } });\n",
  "test/order.test.ts": "test('guest order', () => {});\n",
  "package.json": `${JSON.stringify({ name: "storefront", private: true, type: "module", scripts: { dev: "vite", build: "vite build", test: "vitest run", "db:migrate": "drizzle-kit migrate" }, dependencies: { "drizzle-orm": "^0.44.0", react: "^19.1.0", "react-dom": "^19.1.0" }, devDependencies: { typescript: "^5.8.0", vite: "^7.0.0", vitest: "^3.2.0" } }, null, 2)}\n`,
  "README.md": "# Storefront\n\nWho has no account gets a **link** that works for 30 days.\n\n- one\n- two\n",
};
/** The files of the other projects of the demo. */
const OTHERS: Record<string, Record<string, string>> = {
  "mobile-app": {
    "ios/Info.plist": "<plist version=\"1.0\"></plist>\n",
    "src/camera/Preview.tsx": "export function Preview({ uri }: { uri: string }) {\n  return <Image source={{ uri }} />;\n}\n",
    "src/camera/rotate.ts": "export const upright = (turn: number) => (360 - turn) % 360;\n",
    "src/App.tsx": "export function App() {\n  return <Tabs />;\n}\n",
    "package.json": "{\n  \"name\": \"mobile-app\",\n  \"private\": true\n}\n",
  },
  infrastructure: {
    "modules/backup/main.tf": "resource \"aws_s3_bucket\" \"backup\" {\n  bucket = \"nightly-backup\"\n}\n",
    "main.tf": "module \"backup\" {\n  source = \"./modules/backup\"\n}\n",
    "README.md": "# Infrastructure\n",
  },
};
/** The project a path is in, and its files. */
function filesOf(path: string): { root: string; files: Record<string, string> } {
  const [root, name] = /^.*?\/(?:(mobile-app|infrastructure|email-link)|worktrees\/[^/]+|[^/]+-worktrees\/[^/]+)(?=\/|$)/.exec(path) ?? [ROOT, ""];
  return { root, files: OTHERS[name ?? ""] ?? FILES };
}
const change = (path: string, status: string, additions: number, deletions: number) => ({ path, status, additions, deletions });
const patch = (file: string) => `diff --git a/${file} b/${file}
--- a/${file}
+++ b/${file}
@@ -1,7 +1,10 @@
 import { db } from "../db";
+import { expired } from "../email/link";
 import type { Cart, User } from "../types";
 
-export async function createOrder(user: User, cart: Cart) {
-  if (!user) throw new Error("Sign in first");
+const DAYS = 30;
+
+export async function createOrder(user: User | null, email: string, cart: Cart) {
+  if (!user && !email) throw new Error("Missing email");
 
   const lines = cart.lines.filter((line) => line.count > 0);
@@ -44,3 +47,4 @@ export async function readOrder(key: string) {
   const order = await db.orders.find({ key });
   if (!order) return null;
+  if (expired(order.linkUntil)) return { state: "expired" };
   return { state: "ok", order };
`;

/** What the first and the second terminal have already run. */
const [R, G, D, B, BOLD, OFF] = ["\x1b[31m", "\x1b[32m", "\x1b[90m", "\x1b[34m", "\x1b[1m", "\x1b[0m"];
const RUNS: { command: string; ms: number; exit: number | null; out: string }[][] = [
  [
    { command: "pnpm install", ms: 310, exit: 0, out: Array.from({ length: 42 }, (_, i) => `+ package-${i}`).join("\n") },
    { command: "git status", ms: 60, exit: 0, out: `On branch guest-checkout\n${R}  modified:   src/checkout/order.ts\n  modified:   src/checkout/Confirm.tsx${OFF}\n${G}  new file:   src/email/link.ts${OFF}` },
    { command: "pnpm test", ms: 180, exit: 1, out: `${G}✓${OFF} test/link.test.ts ${D}(4)${OFF}\n${G}✓${OFF} test/discounts.test.ts ${D}(6)${OFF}\n${R}✗${OFF} test/order.test.ts ${D}(5)${OFF}\n\n${BOLD}an order without an account${OFF}\n${R}Error: Missing email${OFF}\n${D}  at createOrder (src/checkout/order.ts:13:34)\n  at test/order.test.ts:9:19${OFF}\n\n${R}1 failed${OFF} · ${G}14 passed${OFF}` },
  ],
  [{ command: "pnpm dev", ms: 0, exit: null, out: `${B}VITE${OFF} ready in 412 ms\n${D}Local: http://localhost:5173/\n02:14:06  hmr update /src/checkout/Confirm.tsx${OFF}\n` }],
];

export function panelAnswers(now: number, emit: (event: string, payload: unknown) => void): Record<string, unknown> {
  let opened = 0;
  const play = async (id: string, nonce: string) => {
    const mark = (body: string) => `\x1b]${body};iko=${nonce}\x07`;
    const say = (data: string) => emit("terminal://output", [{ id, data }]);
    const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
    await wait(50);
    say(`${mark(`633;P;Cwd=${ROOT}`)}${mark("133;A")}$ `);
    for (const { command, ms, exit, out } of RUNS[opened++] ?? []) {
      say(`${command}\r\n${mark(`633;E;${command}`)}${mark("133;C")}${out.replaceAll("\n", "\r\n")}`);
      await wait(ms);
      if (exit === null) return;
      say(`\r\n${mark(`133;D;${exit}`)}${mark("133;A")}$ `);
    }
  };
  const H = 3600_000;
  const commit = (id: string, summary: string, author: string, hours: number, parents: string[], refs: { name: string; kind: string }[] = [], local = false) =>
    ({ id: id.repeat(20), summary, body: "", author, email: `${author.split(" ")[0].toLowerCase()}@example.com`, authoredAt: now - hours * H, committedAt: now - hours * H, parents: parents.map((p) => p.repeat(20)), refs, unpushed: local });
  return {
    list_dir: ({ path }: { path: string }) => {
      const { root, files } = filesOf(path);
      const at = path === root ? "" : `${path.slice(root.length + 1)}/`;
      const names = new Map<string, boolean>();
      for (const file of Object.keys(files)) if (file.startsWith(at)) {
        const [name, ...rest] = file.slice(at.length).split("/");
        names.set(name, rest.length > 0);
      }
      return [...names].map(([name, isDir]) => ({ name, isDir, size: 10, mtimeMs: 0 })).sort((a, b) => Number(b.isDir) - Number(a.isDir) || a.name.localeCompare(b.name));
    },
    read_file: ({ path }: { path: string }) => {
      const { root, files } = filesOf(path);
      return { kind: "text", text: files[path.slice(root.length + 1)] ?? "", dataUrl: null, truncated: false };
    },
    git_tree_status: { repositories: [{ path: ROOT, branch: "guest-checkout", changed: 4, untracked: 1 }], fileColors: {} },
    search_names: ({ query }: { query: string }) => Object.keys(FILES).filter((file) => file.includes(query)).map((rel) => ({ rel, matches: [[rel.indexOf(query), rel.indexOf(query) + query.length]] })),
    search_text: ({ query }: { query: string }) => ({
      more: false,
      hits: Object.entries(FILES).flatMap(([rel, text]) => text.split("\n").flatMap((line, i) => (line.includes(query) ? [{ rel, line: i + 1, text: line, matches: [[line.indexOf(query), line.indexOf(query) + query.length]] }] : []))),
    }),
    git_status: {
      branch: "guest-checkout", ahead: 2, behind: 1,
      staged: [change("src/checkout/order.ts", "modified", 41, 12)],
      unstaged: [change("src/checkout/Confirm.tsx", "modified", 28, 9), change("test/order.test.ts", "modified", 33, 4), change("db/schema.sql", "modified", 6, 9)],
      untracked: [change("src/email/link.ts", "added", 20, 0)],
    },
    git_worktree_list: worktrees,
    git_look_at_worktree: ({ path }: { path: string }) => worktrees.find((worktree) => worktree.path === path),
    git_branches: [{ name: "main", isRemote: false }, { name: "guest-checkout", isRemote: false }, { name: "origin/main", isRemote: true }],
    git_diff: ({ file }: { file: string }) => patch(file),
    git_commit_diff: ({ file }: { file: string }) => patch(file),
    git_commit_files: { total: 2, files: [change("src/checkout/order.ts", "modified", 12, 3), change("src/email/confirm.html", "modified", 4, 1)] },
    git_stash_list: [],
    git_repository_summaries: [{ path: ROOT, branch: "guest-checkout", isWorktree: false, worktrees: [] }],
    terminal_open: ({ id, nonce }: { id: string; nonce: string }) => {
      void play(id, nonce);
      return true;
    },
    terminal_input_mode: { echo: true, canonical: true },
    git_log: {
      more: false, webUrl: null,
      commits: [
        commit("a1", "Email with the link to the order", "Ada Rossi", 1, ["b2"], [{ name: "guest-checkout", kind: "head" }], true),
        commit("b2", "An order may have no user", "Ada Rossi", 3, ["c3"], [], true),
        commit("c3", "Merge 'faster-search' into main", "Luca Bianchi", 20, ["d4", "e5"], [{ name: "main", kind: "branch" }]),
        commit("e5", "Search index by name and brand", "Luca Bianchi", 25, ["f6"], [{ name: "origin/faster-search", kind: "remote" }]),
        commit("d4", "Two discounts and a gift card", "Ada Rossi", 28, ["f6"]),
        commit("f6", "Orders have a number", "Mia Conti", 60, ["a7"], [{ name: "v1.4", kind: "tag" }]),
        commit("a7", "First version of the cart", "Mia Conti", 90, []),
      ],
    },
  };
}
