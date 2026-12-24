// Open /tests/browser/artifact-preview.html with the Vite dev server running.
// The real AppShell with a sample conversation and no backend, where "the AI"
// writes a page: for looking at the artifact panel beside the chat. ?dark,
// ?lang=en. In the console: edit() writes a second version, gallery() opens
// the Artifacts view. A plain browser has no thock-preview protocol: the
// page comes from a blob URL of this origin instead.
const q = new URLSearchParams(location.search);
localStorage.clear();
localStorage.setItem("thock.language", q.get("lang") ?? "it");
if (q.has("dark")) document.documentElement.classList.add("dark");

const PATH = "/p/thock/vendite.html";
const page = (n: number) => `<!doctype html><title>Vendite del trimestre</title><style>body{font:16px system-ui;margin:0;padding:40px;background:${n % 2 ? "#f4f1ea" : "#e7f0f4"}}b{font-size:64px;display:block}button{font:inherit;padding:8px 16px}</style><h1>Vendite del trimestre</h1><b id=n>${n * 120}</b><button onclick="n.textContent=+n.textContent+1">+1</button>`;
const versions = [page(1)];
let content = versions[0];
const view = () => ({
  path: PATH, name: "vendite.html", title: "Vendite del trimestre", session: "claude/s1", workspace: "/p/thock",
  createdAt: Date.now() - 60_000, updatedAt: Date.now() - 1000, versions: versions.map((_, i) => ({ n: i + 1, at: Date.now() - (versions.length - i) * 60_000 })),
  current: versions.indexOf(content) + 1, hasScripts: true, placeholder: false, missing: false, publishedUrl: null,
});
const answers: Record<string, (args: Record<string, unknown>) => unknown> = {
  get_app_settings: () => ({}), list_workspaces: () => [], detect_engines: () => [],
  git_status: () => ({ branch: "dev", staged: [], unstaged: [], untracked: [], ahead: 0, behind: 0 }),
  artifact_list: () => [],
  artifact_track: view,
  artifact_scan: () => [],
  artifact_restore: ({ version }) => { content = versions[Number(version) - 1]; return view(); },
  preview_open: () => ({ token: "t", name: "vendite.html" }),
};
let callbacks = 0;
Object.assign(window, {
  __TAURI_INTERNALS__: {
    invoke: async (cmd: string, args: Record<string, unknown>) => answers[cmd]?.(args) ?? null,
    transformCallback: () => ++callbacks,
    unregisterCallback: () => {},
    metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main", windowLabel: "main" } },
    convertFileSrc: (path: string) => path,
  },
  __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener: () => {} },
});
const src = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, "src")!;
const setAttribute = HTMLIFrameElement.prototype.setAttribute;
HTMLIFrameElement.prototype.setAttribute = function (name, value) {
  if (name === "src" && value.includes("thock-preview")) src.set!.call(this, URL.createObjectURL(new Blob([content], { type: "text/html" })));
  else setAttribute.call(this, name, value);
};

const [{ createRoot }, { MemoryRouter }, { useChatStore }, { EMPTY_SESSION }, { sessionKey }, { followToolResults }, { AppShell }] = await Promise.all([
  import("react-dom/client"),
  import("react-router-dom"),
  import("@thock/chat/features/chat/store"),
  import("@thock/chat/features/chat/store/stream"),
  import("@thock/chat/features/chat/store/persistence"),
  import("@thock/chat/features/chat/artifact-panel/follow-edits"),
  import("../../src/shell/AppShell"),
  import("../../src/index.css"),
  import("@thock/i18n"),
]);

const active = { engine: "claude", sessionId: "s1", workspacePath: "/p/thock" };
const key = sessionKey(active.engine, active.sessionId, active.workspacePath);
const row = (seq: number, role: string, text: string, path?: string) => ({ seq, role, text, path, ts: new Date().toISOString() });
const messages = [
  row(1, "user", "Fammi un artifact con le vendite del trimestre"),
  row(2, "tool", "Write", PATH),
  row(3, "assistant", "Ho creato la pagina `vendite.html`: mostra il totale e un pulsante per aggiungere una vendita."),
];
useChatStore.setState({ init: async () => {} } as never);
createRoot(document.getElementById("root")!).render(
  <MemoryRouter>
    <AppShell />
  </MemoryRouter>,
);
const write = () => followToolResults(key, [{ text: "Write", result: "ok" }], messages, active.workspacePath);
setTimeout(() => {
  useChatStore.setState({
    active,
    workspaces: [{ id: "w", path: active.workspacePath, name: "thock", createdAt: 0 }],
    bySession: { [key]: { ...EMPTY_SESSION, messages } },
  } as never);
  if (!q.has("closed")) setTimeout(write, 300);
}, 300);
Object.assign(window, {
  edit: () => {
    content = page(versions.length + 1);
    versions.push(content);
    write();
  },
  gallery: () => [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Artifact" || b.textContent?.trim() === "Artifacts")?.click(),
});
