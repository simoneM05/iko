// Open /tests/browser/artifact-preview.html with the Vite dev server running.
// The real AppShell with a sample conversation and no backend, where "the AI"
// writes a page: for looking at artifacts inside the chat. ?dark, ?lang=en,
// ?versions=3 (how many it starts with), ?project (a page the AI did not
// make). In the console: write("Warmer") changes the page (or draws a new one
// live), talk(question, answer) speaks of something else. A plain browser has
// no thock-preview protocol: pages come from blob URLs of this origin instead.
const q = new URLSearchParams(location.search);
localStorage.clear();
localStorage.setItem("thock.language", q.get("lang") ?? "it");
if (q.has("dark")) document.documentElement.classList.add("dark");

const en = q.get("lang") === "en";
const TITLE = en ? "Sales of the quarter" : "Vendite del trimestre";
const REQUESTS = en
  ? ["Make me an artifact with the sales of the quarter", "Try it in green", "Now in purple", "Back to blue"]
  : ["Fammi un artifact con le vendite del trimestre", "Metti il verde", "Prova col viola", "Torna al blu"];
const PATH = "/p/thock/vendite.html";
const page = (n: number) => `<!doctype html><title>${TITLE}</title><style>body{font:16px system-ui;margin:0;min-height:100vh;box-sizing:border-box;padding:32px 40px;background:${["#101418", "#1c1410", "#0f1a14", "#17121d"][n % 4]};color:#f2efe9}h1{font-weight:500;margin:0}b{font-size:72px;display:block}.r{display:flex;gap:10px;align-items:end;height:120px;margin:20px 0}.r i{flex:1;background:${["#7aa2ff", "#ff9d5c", "#5ed39a", "#c58bff"][n % 4]};border-radius:6px 6px 0 0}button{font:inherit;padding:8px 16px}</style><h1>${TITLE}</h1><b id=n>${n * 120}</b><div class=r>${[30, 45, 40, 62, 58, 80, 95].map((h) => `<i style="height:${h}%"></i>`).join("")}</div><button onclick="n.textContent=+n.textContent+1">+1</button>`;
const made: { text: string; at: number }[] = [];
let content = "";
const track = () => {
  if (!made.some(({ text }) => text === content)) made.push({ text: content, at: Date.now() });
  return {
    path: PATH, name: "vendite.html", title: TITLE, session: "claude/s1", workspace: "/p/thock",
    createdAt: made[0].at, updatedAt: made.at(-1)!.at, versions: made.map(({ at }, i) => ({ n: i + 1, at })),
    current: made.findIndex(({ text }) => text === content) + 1, hasScripts: true, made: !q.has("project"), placeholder: false, missing: false, publishedUrl: null,
  };
};
const answers: Record<string, (args: Record<string, unknown>) => unknown> = {
  get_app_settings: () => ({}), list_workspaces: () => [], detect_engines: () => [],
  git_status: () => ({ branch: "dev", staged: [], unstaged: [], untracked: [], ahead: 0, behind: 0 }),
  artifact_list: () => [],
  artifact_track: track,
  artifact_scan: () => [],
  artifact_restore: ({ version }) => { content = made[Number(version) - 1].text; return track(); },
  artifact_version_open: ({ version }) => ({ token: "copy", name: String(version) }),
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
const { default: liveHtml } = await import("../../../../crates/thock-files/src/live.html?raw");
const src = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, "src")!;
const setAttribute = HTMLIFrameElement.prototype.setAttribute;
HTMLIFrameElement.prototype.setAttribute = function (name, value) {
  if (name === "src" && value.includes("thock-preview")) {
    const version = /\/copy\/(\d+)$/.exec(value)?.[1];
    const text = value.endsWith("/live") ? liveHtml : version ? made[Number(version) - 1].text : content;
    src.set!.call(this, URL.createObjectURL(new Blob([text], { type: "text/html" })));
  }
  else setAttribute.call(this, name, value);
};

const [{ createRoot }, { MemoryRouter }, { useChatStore }, { EMPTY_SESSION }, { sessionKey }, { followFileDraft, followToolResults, followTurnEnd }, { useArtifacts }, { AppShell }] = await Promise.all([
  import("react-dom/client"),
  import("react-router-dom"),
  import("@thock/chat/features/chat/store"),
  import("@thock/chat/features/chat/store/stream"),
  import("@thock/chat/features/chat/store/persistence"),
  import("@thock/chat/features/chat/artifact-panel/follow-edits"),
  import("@thock/chat/features/chat/artifact-panel/store"),
  import("../../src/shell/AppShell"),
  import("../../src/index.css"),
  import("@thock/i18n"),
]);

const active = { engine: "claude", sessionId: "s1", workspacePath: "/p/thock" };
const key = sessionKey(active.engine, active.sessionId, active.workspacePath);
let seq = 0;
let messages: Record<string, unknown>[] = [];
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
const put = (over: Record<string, unknown> = {}) => useChatStore.setState((s) => {
  const now = { ...(s.bySession[key] ?? EMPTY_SESSION), ...over, messages } as never;
  return { bySession: { ...s.bySession, [key]: now }, streamingByKey: { [key]: (now as { streaming: boolean }).streaming } } as never;
});
const say = (role: string, text: string, path?: string) => {
  messages = [...messages, { seq: ++seq, role, text, path, ts: role === "tool" ? null : new Date().toISOString() }];
  put();
};
const ask = (text: string) => {
  useArtifacts.getState().ask(key);
  say("user", text);
  put({ streaming: true, turnStartedAt: Date.now() });
};
const end = async (text: string) => {
  say("assistant", text);
  put({ streaming: false });
  await followTurnEnd(key);
};
/** "The AI" writes the page a piece at a time: the first one is drawn live. */
const write = async (request: string, ms = 1500) => {
  ask(request);
  const text = page(made.length + 1), pieces = 24;
  for (let i = 0; i < pieces && ms > 0; i++) {
    followFileDraft(key, { path: PATH, text: text.slice((i / pieces) * text.length, ((i + 1) / pieces) * text.length) }, active.workspacePath);
    await wait(ms / pieces);
  }
  content = text;
  say("tool", made.length ? "Edit" : "Write", PATH);
  followToolResults(key, [{ text: "Write", result: "ok" }], messages as never, active.workspacePath);
  await wait(1400);
  await end(en ? "Done: it shows the total, and a button adds one sale." : "Fatto: mostra il totale e un pulsante per aggiungere una vendita.");
};
useChatStore.setState({ init: async () => {} } as never);
createRoot(document.getElementById("root")!).render(
  <MemoryRouter>
    <AppShell />
  </MemoryRouter>,
);
/** For the page's own steps: `?versions=3` starts from a page changed twice. */
const ready = (async () => {
  await wait(300);
  useChatStore.setState({ active, workspaces: [{ id: "w", path: active.workspacePath, name: "thock", createdAt: 0 }], bySession: { [key]: EMPTY_SESSION } } as never);
  for (const request of REQUESTS.slice(0, Number(q.get("versions") ?? 1))) await write(request, 0);
})();
Object.assign(window, {
  ready, write, wait,
  talk: async (request: string, answer: string) => {
    ask(request);
    await wait(300);
    await end(answer);
  },
  artifacts: useArtifacts,
});
