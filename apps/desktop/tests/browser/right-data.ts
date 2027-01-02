// What the pages of the strip on the right and the Git page show in ?demo:
// invented repositories, terminals that answer and three sites. No backend.
import { gitAnswers, putAside, repository, type Changed, type Folder } from "./demo-git";
import { panelAnswers } from "./panels-data";

const home = (name: string) => `/home/ada/${name}`;
const SHOP = home("storefront");
const EMAIL = "/home/ada/worktrees/email-link";
/** Made by an agent on its own: nobody listed it in Iko. */
const SEARCH = "/home/ada/worktrees/search-index";
const APP = home("mobile-app");
const INFRA = home("infrastructure");

/* Repositories ---------------------------------------------------------- */
const SEARCH_FILES: Changed[] = [
      { path: "src/search/find.ts", status: "modified", hunks: [[8, ` export async function find(words: string) {
-  const all = await db.products.list();
-  return all.filter((each) => each.name.includes(words));
+  return db.products.search(words, { limit: 40 });
 }`]] },
      { path: "db/migrations/0042_search_index.sql", status: "added", hunks: [[1, `+CREATE INDEX products_search
+  ON products USING gin (name gin_trgm_ops, brand gin_trgm_ops);`]] },
    ];
const SHOP_FILES: Changed[] = [
      { path: "src/checkout/order.ts", status: "modified", staged: true, hunks: [
        [1, ` import { db } from "../db";
+import { expired } from "../email/link";
 import type { Cart, User } from "../types";
 
-export async function createOrder(user: User, cart: Cart) {
-  if (!user) throw new Error("Sign in first");
+const DAYS = 30;
+
+// An order may have no user: an email address is enough.
+export async function createOrder(
+  user: User | null,
+  email: string,
+  cart: Cart,
+) {
+  if (!user && !email) throw new Error("Missing email");
 
   const lines = cart.lines.filter((line) => line.count > 0);
   if (lines.length === 0) throw new Error("Empty cart");
 
   return db.orders.create({
-    userId: user.id,
-    email: user.email,
+    userId: user?.id ?? null,
+    email: user?.email ?? email,
     lines,
+    linkUntil: inDays(DAYS),
   });
 }`],
        [44, ` export async function readOrder(key: string) {
   const order = await db.orders.find({ key });
   if (!order) return null;
+  if (expired(order.linkUntil)) return { state: "expired" };
   return { state: "ok", order };
 }`],
      ] },
      { path: "src/checkout/Confirm.tsx", status: "modified", hunks: [[1, ` import { Receipt } from "./Receipt";
+import { AskEmail } from "./AskEmail";
 
 export function Confirm({ order }: Props) {
-  return <Receipt order={order} />;
+  if (order.state === "expired") return <AskEmail />;
+  return <Receipt order={order.order} />;
 }`]] },
      { path: "src/email/link.ts", status: "added", hunks: [[1, `+export const link = (key: string) => \`/o/\${key}\`;
+
+export function expired(until: Date): boolean {
+  return until.getTime() < Date.now();
+}`]] },
      { path: "test/order.test.ts", status: "modified", hunks: [[7, ` test("an order has lines", async () => {
   await expect(createOrder(ada, "", empty)).rejects.toThrow("Empty cart");
 });
+
+test("an order without an account", async () => {
+  const order = await createOrder(null, "mia@example.com", cart);
+  expect(order.userId).toBeNull();
+});`]] },
    ];
const EMAIL_FILES: Changed[] = [
      { path: "src/email/confirm.html", status: "modified", hunks: [[8, `   <h1>Thanks for your order</h1>
-  <p>The link works for 24 hours.</p>
+  <p>The link works for 30 days.</p>
+  <p>After that, the page sends you a new one.</p>
   <a href="{{link}}">See the order</a>`]] },
      { path: "src/email/send.ts", status: "modified", hunks: [[21, ` export async function sendLink(order: Order) {
-  const until = inHours(24);
+  const until = inDays(30);
   await mail.send(order.email, "confirm", { link: link(order.key), until });
 }`]] },
    ];
const APP_FILES: Changed[] = [
      { path: "app/screens/Orders.tsx", status: "modified", staged: true, hunks: [[12, ` export function Orders() {
-  const orders = useOrders();
+  const { orders, refreshing, refresh } = useOrders();
   return (
     <FlatList
       data={orders}
+      refreshing={refreshing}
+      onRefresh={refresh}
       renderItem={({ item }) => <OrderRow order={item} />}
     />
   );
 }`]] },
      { path: "app/hooks/use-orders.ts", status: "modified", hunks: [[3, ` export function useOrders() {
-  return useQuery("orders", fetchOrders).data ?? [];
+  const query = useQuery("orders", fetchOrders);
+  return { orders: query.data ?? [], refreshing: query.isFetching, refresh: query.refetch };
 }`]] },
      { path: "app/legacy/PullToRefresh.tsx", status: "deleted", hunks: [[1, `-export function PullToRefresh({ children }) {
-  return <View>{children}</View>;
-}`]] },
    ];
const NIGHTLY: Changed[] = [{ path: "servers/backup.tf", status: "modified", hunks: [[4, ` resource "backup_plan" "orders" {
-  schedule = "0 3 * * 0"
+  schedule = "0 3 * * *"
+  keep     = 30
   target   = database.orders.id
 }`]] }];
const line = (path: string, at: number, text: string): Changed[] => [{ path, status: "modified", hunks: [[at, text]] }];
const shop = repository([
  ["a1", "Email with the link to the order", "Ada Rossi", 1, ["b2"], [{ path: "src/email/confirm.html", status: "modified", hunks: [[8, `   <h1>Thanks for your order</h1>
-  <p>Sign in to see it.</p>
+  <a href="{{link}}">See the order</a>
   <p>We write again when it leaves.</p>`]] }]],
  ["b2", "An order may have no user", "Ada Rossi", 3, ["c3"], [{ path: "db/migrations/0012_orders_without_user.sql", status: "added", hunks: [[1, `+ALTER TABLE orders ALTER COLUMN user_id DROP NOT NULL;
+ALTER TABLE orders ADD COLUMN email text;`]] }]],
  ["5c", "Measure where the search spends its time", "Codex", 0.2, ["d4"], [{ path: "src/search/timing.ts", status: "added", hunks: [[1, `+export async function timed<T>(name: string, run: () => Promise<T>) {
+  const start = performance.now();
+  const found = await run();
+  console.info(name, Math.round(performance.now() - start), "ms");
+  return found;
+}`]] }]],
  ["e1", "A page for expired links", "Ada Rossi", 2, ["c3"], [{ path: "src/email/expired.html", status: "added", hunks: [[1, `+<h1>This link has expired</h1>
+<p>We have sent you a new one.</p>`]] }]],
  ["k1", "Bigger buttons in the cart", "Mia Conti", 2.5, ["k2"], line("src/cart/cart.css", 31, ` .pay {
-  height: 36px;
+  height: 48px;
 }`)],
  ["k2", "The cart fits small screens", "Mia Conti", 6, ["d4"], line("src/cart/cart.css", 4, ` .cart {
-  width: 420px;
+  width: min(420px, 100%);
 }`)],
  ["n2", "Fix the total with a gift card", "Mia Conti", 4, ["n1"], line("src/cart/total.ts", 12, ` export function total(cart: Cart) {
-  return sum(cart.lines) - cart.gift;
+  return Math.max(0, sum(cart.lines) - cart.gift);
 }`)],
  ["n1", "Smaller pictures in the list", "Luca Bianchi", 5, ["c3"], line("src/shop/Picture.tsx", 7, ` export function Picture({ src }: Props) {
-  return <img src={src} />;
+  return <img src={small(src)} loading="lazy" />;
 }`)],
  ["r1", "Pay with a gift card", "Luca Bianchi", 7, ["c3"], line("src/cart/gift.ts", 1, `+export const isGift = (code: string) => code.startsWith("GIFT-");`)],
  ["c3", "Merge feat/search into main", "Luca Bianchi", 20, ["d4", "e5"]],
  ["e5", "Search index by name and brand", "Luca Bianchi", 22, ["e6"], [...SHOP_FILES, ...SEARCH_FILES, ...EMAIL_FILES].map((file) => ({ ...file, staged: undefined }))],
  ["e6", "A page for the search", "Luca Bianchi", 25, ["f6"], SEARCH_FILES.slice(0, 1)],
  ["d4", "Two discounts and a gift card", "Ada Rossi", 28, ["f6"], line("src/cart/total.ts", 3, `+const GIFT = "gift";
 const ONE = "one";
-const KINDS = [ONE];
+const TWO = "two";
+const KINDS = [ONE, TWO, GIFT];`)],
  ["f6", "Orders have a number", "Mia Conti", 60, ["a7"], line("src/checkout/order.ts", 40, ` const order = {
+  number: await next("orders"),
   lines,
 };`)],
  ["a7", "First version of the cart", "Mia Conti", 90, [], SHOP_FILES.slice(2, 3)],
], {
  local: { main: "c3", "feat/checkout": "a1", "perf/search-index": "5c", "fix/email-link": "e1", "fix/cart-buttons": "k1", "feat/search": "e5", "feat/results-page": "e6" },
  remote: { main: "n2", "feat/checkout": "b2", "fix/email-link": "e1", "fix/cart-buttons": "k1", "feat/gift-cards": "r1" },
  tags: { "v1.5": "c3", "v1.4": "f6" },
});
putAside(shop, "feat/checkout", "Everything on one page", 26, line("src/checkout/Steps.tsx", 9, ` export function Steps() {
-  return <Wizard pages={[Address, Payment, Summary]} />;
+  return <Page parts={[Address, Payment, Summary]} />;
 }`));
const app = repository([
  ["w1", "A map of the delivery", "Mia Conti", 9, ["m2"], APP_FILES.slice(0, 1)],
  ["o1", "Saved lists open without the network", "Codex", 25, ["m2"], APP_FILES.slice(0, 1)],
  ["q1", "Say why the camera is needed", "Ada Rossi", 170, ["m3"], APP_FILES.slice(1, 2)],
  ["m1", "Dark theme for the order page", "Mia Conti", 5, ["m2"], APP_FILES.slice(0, 2)],
  ["m2", "Push notifications on Android", "Mia Conti", 30, ["m3"], APP_FILES.slice(1, 2)],
  ["m3", "Sign in with a code", "Luca Bianchi", 52, [], APP_FILES.slice(0, 1)],
], { local: { main: "m1", "fix/photo-rotation": "m1", "feat/offline-lists": "o1", "fix/camera-crash": "q1" }, remote: { main: "m1", "feat/delivery-map": "w1", "feat/offline-lists": "m2", "fix/camera-crash": "q1" }, tags: { "v3.2": "m2" } });
const infra = repository([
  ["h1", "Copy the backups to a second region", "Claude", 3, ["i1"], NIGHTLY],
  ["i1", "Backups every night", "Luca Bianchi", 26, ["i2"], NIGHTLY],
  ["i2", "Two servers behind the balancer", "Luca Bianchi", 70, [], NIGHTLY],
], { local: { main: "i1", "feat/second-region": "h1" }, remote: { main: "i1" } });

const FOLDERS: Record<string, Folder> = {
  [SHOP]: { repo: shop, branch: "feat/checkout", files: SHOP_FILES },
  [SEARCH]: { repo: shop, branch: "perf/search-index", files: SEARCH_FILES },
  [EMAIL]: { repo: shop, branch: "fix/email-link", files: EMAIL_FILES },
  [APP]: { repo: app, branch: "fix/photo-rotation", files: APP_FILES },
  [INFRA]: { repo: infra, branch: "feat/second-region", files: [] },
};
const NONE: Folder = { repo: repository([["z", "First commit", "Ada Rossi", 99, [], NIGHTLY]], { local: { main: "z" }, remote: { main: "z" } }), branch: "main", files: [] };
const folderAt = (path: string) => FOLDERS[path] ?? NONE;

/* Terminals ------------------------------------------------------------- */
const [R, G, D, B, BOLD, OFF] = ["\x1b[31m", "\x1b[32m", "\x1b[90m", "\x1b[34m", "\x1b[1m", "\x1b[0m"];
interface Run { command: string; exit: number | null; out: string }
const DEV: Run = { command: "pnpm dev", exit: null, out: `\n  ${B}VITE${OFF} ready in 412 ms\n\n  ${D}Local:${OFF}   http://localhost:5173/\n\n${D}10:14:06${OFF} hmr update /src/checkout/Confirm.tsx\n${D}10:14:31${OFF} hmr update /src/checkout/order.ts\n` };
const TEST: Run = { command: "pnpm test", exit: 0, out: `${G}✓${OFF} test/link.test.ts ${D}(4)${OFF}\n${G}✓${OFF} test/discounts.test.ts ${D}(6)${OFF}\n${G}✓${OFF} test/order.test.ts ${D}(5)${OFF}\n\n${G}15 passed${OFF} ${D}in 1.2 s${OFF}` };
const STATUS: Run = { command: "git status -s", exit: 0, out: `${G}M ${OFF} src/checkout/order.ts\n${R} M${OFF} src/checkout/Confirm.tsx\n${R} M${OFF} test/order.test.ts\n${R}??${OFF} src/email/link.ts` };
const RUNS: Record<string, Run[]> = {
  "demo-dev": [DEV],
  "demo-test": [STATUS, TEST],
  "demo-db": [{ command: "pnpm db:migrate", exit: 0, out: `${G}✓${OFF} 0012_orders_without_user.sql\n${G}✓${OFF} 0013_link_until.sql\n\n${BOLD}2 migrations applied${OFF}` }],
};
function answerTo(command: string): Run {
  if (command === "pnpm dev") return DEV;
  if (/test/.test(command)) return { ...TEST, command };
  if (/^git (status|diff)/.test(command)) return { ...STATUS, command };
  if (command === "ls") return { command, exit: 0, out: `${B}db${OFF}  package.json  README.md  ${B}src${OFF}  ${B}test${OFF}` };
  if (command === "pwd") return { command, exit: 0, out: SHOP };
  if (command.startsWith("echo ")) return { command, exit: 0, out: command.slice(5).replaceAll(/["']/g, "") };
  return { command, exit: 0, out: `${D}(demo) ${command}${OFF}` };
}

/* Sites ----------------------------------------------------------------- */
const page = (title: string, css: string, body: string) => ({ title, html: `<style>:host{font:15px/1.5 system-ui,sans-serif;color:#1c1b19}*{box-sizing:border-box;margin:0}${css}</style>${body}` });
const thing = (name: string, price: string, colour: string) => `<div class="p"><i style="background:${colour}"></i><b>${name}</b><span>${price}</span></div>`;
const SITES: Record<string, { title: string; html: string }> = {
  "localhost:5173": page("Storefront", `main{padding:22px 26px}nav{display:flex;gap:18px;align-items:center;margin-bottom:26px}nav b{font-size:18px;margin-right:auto}h1{font:600 30px/1.15 Georgia,serif;margin-bottom:18px}.g{display:grid;grid-template-columns:repeat(auto-fill,minmax(130px,1fr));gap:16px}.p{display:grid}.p i{height:120px;border-radius:10px;margin-bottom:8px}.p span{color:#77716a}`,
    `<main><nav><b>Bottega</b><span>Shop</span><span>Cart (2)</span></nav><h1>Things for the kitchen</h1><div class="g">${thing("Coffee pot", "€ 34", "#c9b8a2")}${thing("Bread knife", "€ 22", "#a9b7a6")}${thing("Blue bowl", "€ 16", "#9fb0c4")}${thing("Linen towel", "€ 12", "#d8cdb9")}${thing("Oak board", "€ 41", "#b99877")}${thing("Salt jar", "€ 18", "#c6c3bd")}</div></main>`),
  "localhost:6006": page("Components", `main{display:grid;grid-template-columns:130px 1fr;min-height:100%}aside{background:#f4f4f2;padding:16px;display:grid;gap:8px;align-content:start;font-size:13px;color:#66625c}aside b{color:#1c1b19}section{padding:26px;display:flex;flex-wrap:wrap;gap:12px;align-content:start}h2{width:100%;font-size:20px}.b{padding:9px 18px;border-radius:9px;background:#1c1b19;color:#fff}.s{background:#ecebe7;color:#1c1b19}.d{background:#b5442f}`,
    `<main><aside><b>Button</b><span>Field</span><span>Receipt</span><span>Cart row</span></aside><section><h2>Button</h2><span class="b">Pay</span><span class="b s">Back to cart</span><span class="b d">Remove</span></section></main>`),
  "localhost:8081": page("Photos", `main{padding:24px}h1{font-size:24px;margin-bottom:16px}.g{display:grid;grid-template-columns:repeat(3,1fr);gap:6px}i{height:110px;border-radius:6px}`,
    `<main><h1>Photos</h1><div class="g">${["#8fa3b8", "#c4a98a", "#93a88e", "#b58f86", "#d3c7ae", "#7f8b99"].map((colour) => `<i style="background:${colour}"></i>`).join("")}</div></main>`),
  "localhost:3000": page("Docs", `main{max-width:560px;padding:28px;display:grid;gap:12px}h1{font-size:26px}code{display:block;padding:12px;border-radius:9px;background:#f1f0ec;font:13px/1.5 ui-monospace,monospace}`,
    `<main><h1>Orders without an account</h1><p>Send an email address in place of the user. The answer has a link that works for 30 days.</p><code>POST /orders<br>{ "email": "mia@example.com", "lines": [ … ] }</code><p>When the link has expired, the page sends a new one.</p></main>`),
};
export function sitePage(url: string): { title: string; html: string } {
  const { host } = new URL(url);
  return SITES[host] ?? page(host, "main{padding:40px;color:#66625c}", `<main>${host.replaceAll(/[^\w.:-]/g, "")}: nella demo si aprono localhost:5173, localhost:6006 e localhost:3000.</main>`);
}

export function rightData(now: number, emit: (event: string, payload: unknown) => void) {
  const nonces = new Map<string, string>();
  const mark = (id: string, body: string) => `\x1b]${body};iko=${nonces.get(id)}\x07`;
  const say = (id: string, data: string) => emit("terminal://output", [{ id, data }]);
  const done = (id: string, exit: number) => say(id, `\r\n${mark(id, `133;D;${exit}`)}${mark(id, "133;A")}$ `);
  const busy = new Set<string>();
  const run = async (id: string, { command, exit, out }: Run) => {
    say(id, `${command}\r\n${mark(id, `633;E;${command}`)}${mark(id, "133;C")}${out.replaceAll("\n", "\r\n")}`);
    if (exit === null) return void busy.add(id);
    await wait(180);
    done(id, exit);
  };
  const start = async (id: string, cwd: string) => {
    await wait(50);
    say(id, `${mark(id, `633;P;Cwd=${cwd}`)}${mark(id, "133;A")}$ `);
    for (const each of RUNS[id] ?? []) await run(id, each);
  };
  const { list_dir, read_file, search_names, search_text } = panelAnswers(now, emit);
  const answers: Record<string, unknown> = {
    list_dir, read_file, search_names, search_text,
    git_tree_status: { repositories: [{ path: SHOP, branch: "feat/checkout", changed: 3, untracked: 1 }], fileColors: {} },
    ...gitAnswers(folderAt),
    git_repository_summaries: ({ paths }: { paths: string[] }) => paths.map((path) => ({ path, branch: folderAt(path).branch, isWorktree: false, worktrees: [] })),
    terminal_open: ({ id, nonce, cwd }: { id: string; nonce: string; cwd?: string }) => {
      nonces.set(id, nonce);
      void start(id, cwd ?? SHOP);
      return true;
    },
    terminal_input_mode: { echo: true, canonical: true },
    terminal_write: ({ id, data }: { id: string; data: string }) => {
      if (data.includes("\x03") && busy.delete(id)) {
        say(id, "^C");
        done(id, 130);
        return null;
      }
      // eslint-disable-next-line no-control-regex
      const command = data.replaceAll(/\x1b\[20[01]~|[\x00-\x1f]/g, "").trim();
      if (command && !busy.has(id)) void run(id, answerTo(command));
      return null;
    },
  };
  const site = (id: number, address: string, title: string) => ({ id, url: address, asked: address, title, loads: 1 });
  return {
    answers,
    terminals: { tabsByWorkspace: { [SHOP]: [{ id: "demo-dev" }, { id: "demo-test" }] }, activeByWorkspace: { [SHOP]: "demo-test" } },
    sites: { [SHOP]: { list: [site(9001, "http://localhost:5173/", "Storefront"), site(9004, "http://localhost:3000/docs", "Docs")], active: 9001 }, "/work/mobile-app": { list: [site(9003, "http://localhost:8081/", "Photos")], active: 9003 } },
  };
}

const CITY: Changed[] = [
  { path: "src/stores/filter.ts", status: "added", hunks: [[1, `+import type { Store } from "./store";
+
+export const inCity = (stores: Store[], city: string | null) =>
+  city ? stores.filter((store) => store.city === city) : stores;`]] },
  { path: "src/stores/StoreList.tsx", status: "modified", hunks: [[6, ` export function StoreList({ stores }: Props) {
-  return <List items={stores} />;
+  const [city, setCity] = useSearchParam("city");
+  return (
+    <>
+      <CityFilter stores={stores} value={city} onChange={setCity} />
+      <List items={inCity(stores, city)} />
+    </>
+  );
 }`]] },
];

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

interface Listed { id: string; path: string; name: string; parentId?: string; [more: string]: unknown }

/** The worktrees of the invented projects, made and taken away as git would.
 *  `workspaces` is what the app lists. */
export function worktreeAnswers(workspaces: Listed[], emit: (event: string, payload: unknown) => void, opened: (sessionId: string, state: string) => void) {
  const made: Record<string, string[]> = { [SHOP]: [EMAIL, SEARCH] };
  const info = (path: string, isMain = false) => ({ path, branch: folderAt(path).branch, head: "4be1c0d2f7a9", isMain, locked: false, prunable: false });
  const mainOf = (path: string) => Object.keys(made).find((main) => main === path || made[main].includes(path)) ?? path;
  const add = (path: string, parentId: string | undefined, meta: unknown) => {
    const known = workspaces.find((each) => each.path === path);
    if (known) return known;
    const parent = workspaces.find((each) => each.id === parentId);
    const one = { ...parent, id: `w-${workspaces.length + 1}`, name: path.split("/").pop()!, path, ...(parentId && { kind: "worktree", parentId }), meta };
    workspaces.push(one);
    return one;
  };
  const stopped = new Set<string>();
  return {
    // A chat started in the demo answers by itself.
    send_message: ({ runId, engine, sessionId, workspacePath, prompt }: { runId: string; engine: string; sessionId: string | null; workspacePath: string; prompt: string }) => {
      const id = sessionId ?? `demo-${runId}`;
      let seq = 0;
      const tell = (kind: string, data: unknown) => emit("engine://event", [{ runId, sessionId: id, engine, seq: ++seq, kind, data, ts: Date.now() }]);
      void (async () => {
        await wait(300);
        tell("session", id);
        const say = async (text: string) => {
          for (const word of text.split(/(?<= )/)) {
            await wait(60);
            tell("delta", word);
          }
        };
        if (/pull request/i.test(prompt)) {
          await say("I'll commit what is missing, then push.\n\n");
          await wait(1200);
          opened(id, "checksRunning");
          await say("The pull request is open towards `main`.");
          tell("done", {});
          await wait(6000);
          return opened(id, "open");
        }
        const folder = FOLDERS[workspacePath];
        if (!folder || folder.files.length > 0) {
          await say("I'll read the code and start.");
          await wait(2000);
          return tell("done", {});
        }
        await say("I'll read the code and start.\n\n");
        await wait(1500);
        // The agent gives its branch a name once it knows the work.
        const { local } = folder.repo;
        local.set("feat/city-filter", local.get(folder.branch)!);
        local.delete(folder.branch);
        folder.branch = "feat/city-filter";
        folder.files = CITY;
        await say("Done: the store list can be filtered by city, and the city stays in the page address.");
        tell("done", {});
      })();
      return { runId, sessionId: id };
    },
    list_workspaces: () => [...workspaces],
    "plugin:dialog|open": () => ["/home/ada/company-site"],
    github_repos: async () => {
      await wait(500);
      const hour = 3_600_000;
      return [
        ["acme", "design-system", "Buttons, colours and type for every Acme app", true, 2],
        ["acme", "warehouse-api", "Stock, orders and deliveries", true, 9],
        ["ada", "dotfiles", "My terminal and editor settings", false, 31],
        ["acme", "docs-site", "Guides for the people who use Acme", false, 76],
        ["ada", "recipes", "A small app for family recipes", false, 210],
        ["acme", "label-printer", "Prints the labels of the warehouse", true, 420],
      ].map(([owner, name, description, closed, hours]) => ({ owner, name, description, private: closed, updatedAt: Date.now() - Number(hours) * hour }));
    },
    project_clone: async ({ id, folder, name }: { id: string; folder: string; name: string }) => {
      for (let percent = 4; percent <= 100; percent += 8) {
        emit("project-clone://progress", { id, percent });
        await wait(220);
      }
      return `${folder.replace("~", "/home/ada")}/${name}`;
    },
    add_workspace: ({ path, parentId, meta }: { path: string; parentId?: string; meta?: unknown }) => add(path, parentId, meta),
    remove_workspace: ({ id }: { id: string }) => void workspaces.splice(0, workspaces.length, ...workspaces.filter((each) => each.id !== id)),
    git_worktree_list: ({ repoPath }: { repoPath: string }) => [info(mainOf(repoPath), true), ...(made[mainOf(repoPath)] ?? []).map((path) => info(path))],
    git_look_at_worktree: ({ path }: { path: string }) => info(path),
    git_branch_merged: false,
    git_worktree_remove: ({ worktreePath }: { worktreePath: string }) => {
      for (const main of Object.keys(made)) made[main] = made[main].filter((path) => path !== worktreePath);
      return { orphanDirectory: false, branchDeleted: true };
    },
    git_worktree_create_cancel: ({ creationId }: { creationId: string }) => (stopped.add(creationId), true),
    git_worktree_create: ({ creationId, args }: { creationId: string; args: { repoPath: string; parentWorkspaceId: string; branch: string; worktreePath: string } }) => {
      const tell = (stage: string) => emit("worktree://create-progress", { creationId, stage });
      void (async () => {
        for (const stage of ["validate", "add", "register"]) {
          tell(stage);
          await wait(700);
          if (stopped.has(creationId)) return tell("canceled");
        }
        const main = mainOf(args.repoPath);
        made[main] = [...(made[main] ?? []), args.worktreePath];
        const { repo } = folderAt(main);
        repo.local.set(args.branch, repo.remote.get("main")!);
        FOLDERS[args.worktreePath] = { repo, branch: args.branch, files: [] };
        add(args.worktreePath, args.parentWorkspaceId, { worktree: { branch: args.branch, repoRoot: main } });
        tell("done");
      })();
      return null;
    },
  };
}
