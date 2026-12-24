// Native replay for conversation switches and side panels (ticket #99).
// Synthetic data only: every IPC method is replaced by a stub, so no command,
// file, git repository or PTY of the developer is touched.
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import type { Message, DirEntry } from "@thock/ipc";
import { ipc } from "@thock/ipc";
import { MessageTimeline } from "@thock/chat/features/chat/components/MessageTimeline";
import { EMPTY_SESSION, type SessionState } from "@thock/chat/features/chat/store/stream";
import { ChatSidePanel } from "@thock/chat/features/chat/ChatSidePanel";
import "@thock/chat/features/chat/panel-tabs";
import { useGitStore } from "@thock/git/features/git/store";
import { useFilesStore } from "@thock/files/features/files/store";
import { TerminalDock } from "@thock/terminal/features/terminal/TerminalDock";
import { useTerminalStore } from "@thock/terminal/features/terminal/store";

const workspacePath = "/panels-fixture";
const stubbed: string[] = [];
const dir = (name: string): DirEntry => ({ name, isDir: true, size: 0, mtimeMs: 0 });
const file = (name: string): DirEntry => ({ name, isDir: false, size: 1, mtimeMs: 0 });
const ipcRecord = ipc as unknown as Record<string, unknown>;
for (const name of Object.keys(ipcRecord)) {
  if (typeof ipcRecord[name] !== "function") continue;
  ipcRecord[name] = async () => { stubbed.push(name); return null; };
}
ipc.listDir = async (path) => path === workspacePath
  ? [...Array.from({ length: 40 }, (_, i) => dir(`dir-${String(i).padStart(3, "0")}`)),
    ...Array.from({ length: 260 }, (_, i) => file(`file-${String(i).padStart(3, "0")}.ts`))]
  : [];
ipc.gitTreeStatus = async () => ({ repositories: [], fileColors: {} });
ipc.terminalOpen = async () => undefined as never;
ipc.terminalResize = async () => undefined as never;
ipc.terminalWrite = async () => undefined as never;

useFilesStore.setState({ repositories: {}, selectedPath: null });
const change = (index: number) => ({
  path: `src/module-${String(index).padStart(3, "0")}/index.ts`, status: "M", additions: 12, deletions: 3,
});
useGitStore.setState({
  statusByWorkspace: {
    [workspacePath]: {
      branch: "main",
      staged: Array.from({ length: 20 }, (_, i) => change(i)),
      unstaged: Array.from({ length: 180 }, (_, i) => change(20 + i)),
      untracked: [],
    },
  },
  branchesByWorkspace: { [workspacePath]: [{ name: "main" }] },
  refresh: async () => {},
  loadBranches: async () => {},
  stage: async () => {},
  unstage: async () => {},
  openDiff: () => {},
} as never);

// About the largest real conversation measured (591 rows): turns of a user
// question, a Markdown answer with list, table and code, and tool rows.
function conversation(tag: string, rows = 600): SessionState {
  const messages: Message[] = [];
  let turn = 0;
  while (messages.length < rows) {
    const seq = () => messages.length + 1;
    messages.push({ seq: seq(), role: "user", text: `${tag} domanda ${turn}: perché il test fallisce su Linux? 🙂`, ts: null });
    for (let t = 0; t < 3 && messages.length < rows; t++) {
      messages.push({
        seq: seq(), role: "tool", text: "Read", toolCallId: `${tag}-${turn}-${t}`,
        args: { path: `src/${tag}/file-${turn}-${t}.ts` },
        result: `// ${tag} ${turn} ${t}\n` + "export const value = compute(input) + 1;\n".repeat(80), ts: null,
      } as Message);
    }
    if (messages.length >= rows) break;
    const code = Array.from({ length: 30 }, (_, l) => `  const step${l} = await run("${tag}-${turn}-${l}");`).join("\n");
    messages.push({
      seq: seq(), role: "assistant", ts: null,
      text: `Ho controllato **${tag}-${turn}**. Ecco cosa succede, con CJK 中文 ed emoji 👩‍💻:\n\n` +
        `- il primo passo carica la configurazione\n- il secondo apre il file\n- il terzo confronta i risultati\n\n` +
        `| File | Stato |\n| --- | --- |\n| a.ts | ok |\n| b.ts | da rivedere |\n\n` +
        "```ts\nasync function main() {\n" + code + "\n}\n```\n\n" +
        `Fatto per il turno ${turn}.`,
    });
    turn++;
  }
  const last = `FINE-${tag}`;
  messages.push({ seq: messages.length + 1, role: "assistant", text: `Riepilogo finale **${last}**.`, ts: null });
  return { ...EMPTY_SESSION, messages };
}

const frame = () => new Promise<number>(resolve => requestAnimationFrame(resolve));

/** Time from the trigger to the first frame where `ready` holds, and the
 * longest frame gap from the trigger until 10 frames after that. */
async function phase(trigger: () => void, ready: () => boolean) {
  await frame();
  const preReady = ready();
  const start = performance.now();
  trigger();
  let last = start;
  let maxGap = 0;
  let readyMs: number | null = null;
  for (let n = 0; n < 600; n++) {
    const now = await frame();
    maxGap = Math.max(maxGap, now - last);
    last = now;
    if (readyMs === null && ready()) readyMs = now - start;
    if (readyMs !== null) {
      for (let k = 0; k < 10; k++) {
        const next = await frame();
        maxGap = Math.max(maxGap, next - last);
        last = next;
      }
      break;
    }
  }
  return { readyMs, maxGap, preReady };
}

/** Text of an element only while it is laid out and not hidden. */
function shown(selector: string) {
  const element = document.querySelector<HTMLElement>(selector);
  if (!element) return "";
  const box = element.getBoundingClientRect();
  if (box.width < 40 || box.height < 40 || getComputedStyle(element).visibility !== "visible") return "";
  return element.innerText;
}

function median(values: number[]) {
  const sorted = values.slice().sort((a, b) => a - b);
  return sorted.length ? Math.round(sorted[Math.floor(sorted.length / 2)]) : null;
}

type Api = {
  setVisible: (index: number) => void;
  setFresh: (session: SessionState | null) => void;
  setPanel: (tab: string | null) => void;
};
let api: Api | null = null;
const sessions = [conversation("A"), conversation("B")];

function Fixture() {
  const [visible, setVisible] = useState(0);
  const [fresh, setFresh] = useState<SessionState | null>(null);
  const [panel, setPanel] = useState<string | null>(null);
  api = { setVisible, setFresh, setPanel };
  return (
    <div className="flex h-[720px] w-[1000px] text-text-primary">
      <div className="relative h-full flex-1" id="timelines">
        {fresh ? (
          <div className="absolute inset-0 flex flex-col" id="fresh">
            <MessageTimeline session={fresh} streaming={false} workspacePath={workspacePath} onLoadEarlier={() => {}} />
          </div>
        ) : sessions.map((session, i) => (
          <div key={i} id={`kept-${i}`} aria-hidden={visible !== i}
            className={visible === i ? "absolute inset-0 flex flex-col" : "invisible pointer-events-none absolute inset-0 flex flex-col"}>
            <MessageTimeline session={session} streaming={false} workspacePath={workspacePath}
              visible={visible === i} onLoadEarlier={() => {}} />
          </div>
        ))}
        <div className="absolute inset-x-0 bottom-0"><TerminalDock workspacePath={workspacePath} /></div>
      </div>
      <div id="panel" className="flex h-full w-[380px]">
        {panel !== null && (
          <ChatSidePanel
            active={{ engine: "claude", sessionId: null, workspacePath }}
            panelRef={{ current: null }}
            panelWidth={378}
            panelCollapsed={false}
            dragging={null}
            panelTab={panel}
            onResizeStart={() => {}}
          />
        )}
      </div>
    </div>
  );
}


export async function runPanels() {
  createRoot(document.getElementById("fixture")!).render(<Fixture />);
  for (let i = 0; i < 10; i++) await frame();
  // Both kept timelines get their first visible mount before timing switches.
  flushSync(() => api!.setVisible(1));
  for (let i = 0; i < 30; i++) await frame();
  flushSync(() => api!.setVisible(0));
  for (let i = 0; i < 30; i++) await frame();
  if (document.hidden) return { status: "FAIL", error: "hidden window" };
  document.title = "replay-start";

  const kept: { readyMs: number | null; maxGap: number; preReady: boolean }[] = [];
  for (let n = 0; n < 10; n++) {
    const target = (n + 1) % 2;
    kept.push(await phase(() => api!.setVisible(target),
      () => shown(`#kept-${target}`).includes(`FINE-${target ? "B" : "A"}`)));
  }
  const fresh: { readyMs: number | null; maxGap: number; preReady: boolean }[] = [];
  for (let n = 0; n < 5; n++) {
    const session = conversation(`C${n}`);
    fresh.push(await phase(() => api!.setFresh(session), () => shown("#fresh").includes(`FINE-C${n}`)));
  }
  const panels: Record<string, { readyMs: number | null; maxGap: number; preReady: boolean }[]> = { changes: [], files: [], terminal: [] };
  for (let n = 0; n < 5; n++) {
    panels.changes.push(await phase(() => api!.setPanel("changes"), () => shown("#panel").includes("module-000")));
    api!.setPanel(null);
    for (let i = 0; i < 60 && shown("#panel") !== ""; i++) await frame();
    for (let i = 0; i < 10; i++) await frame();
    panels.files.push(await phase(() => api!.setPanel("files"), () => shown("#panel").includes("dir-000")));
    api!.setPanel(null);
    for (let i = 0; i < 60 && shown("#panel") !== ""; i++) await frame();
    for (let i = 0; i < 10; i++) await frame();
    panels.terminal.push(await phase(() => useTerminalStore.getState().toggle(workspacePath),
      () => shown(".xterm-screen") !== "" || Boolean(document.querySelector<HTMLElement>(".xterm-screen")?.offsetHeight)));
    useTerminalStore.getState().toggle(workspacePath);
    for (let i = 0; i < 10; i++) await frame();
  }
  const sum = (samples: { readyMs: number | null; maxGap: number; preReady: boolean }[]) => ({
    readyMedianMs: median(samples.map(s => s.readyMs ?? Infinity)),
    readyMaxMs: Math.round(Math.max(...samples.map(s => s.readyMs ?? Infinity))),
    maxFrameMedianMs: median(samples.map(s => s.maxGap)),
    maxFrameMaxMs: Math.round(Math.max(...samples.map(s => s.maxGap))),
    preReady: samples.filter(s => s.preReady).length,
  });
  const all = [...kept, ...fresh, ...Object.values(panels).flat()];
  return {
    status: all.every(s => s.readyMs !== null && !s.preReady) && !document.hidden ? "PASS" : "FAIL",
    hidden: document.hidden,
    preReady: all.filter(s => s.preReady).length,
    rows: sessions[0].messages.length,
    switchKept: sum(kept),
    switchNew: sum(fresh),
    openChanges: sum(panels.changes),
    openFiles: sum(panels.files),
    openTerminal: sum(panels.terminal),
    stubbedIpc: [...new Set(stubbed)].sort(),
  };
}
