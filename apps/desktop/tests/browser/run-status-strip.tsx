// Open /tests/browser/run-status-strip.html with the Vite dev server running.
// Visual fixture for the chat run-status strip: seeded chat/git stores, no
// IPC, no saved conversation. Buttons replay a live turn and its settlement.
import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import "../../src/index.css";
import i18n from "../../src/lib/i18n";
import { useChatStore } from "../../src/features/chat/store";
import { useGitStore } from "../../src/features/git/store";
import { RunStatusStrip } from "../../src/features/chat/components/RunStatusStrip";
import { AGENT_STATUS_ROLE, type Message, type TodosPayload } from "../../src/lib/ipc";

const KEY = "run-status-fixture";
const WS = "/ws";

function msg(seq: number, role: string, text: string, path?: string): Message {
  return { seq, role, text, path: path ?? null, ts: null };
}
function todoMsg(seq: number, todos: TodosPayload): Message {
  return { seq, role: "tool", text: "todo", ts: null, todos };
}

/** One settled spawn (a later assistant row exists), one still running, two
 * edited files — the mid-turn shape. */
const TURN: Message[] = [
  msg(1, "user", "Help me fix these failing tests"),
  todoMsg(7, {
    replace: true,
    items: [
      { content: "Reproduce the failing cases", status: "complete" },
      { content: "Find the root cause", status: "complete" },
      { content: "Dispatch parallel fixes", status: "active" },
      { content: "Regression check", status: "pending" },
      { content: "Update snapshots", status: "blocked" },
    ],
  }),
  {
    ...msg(2, "tool", "task · Fix auth token refresh tests"),
    args: {
      tasks: [{ name: "AuthFix", description: "Fix auth token refresh tests", agent: "task", task: "Fix auth token refresh tests" }],
    },
  },
  msg(3, "tool", "edit_file", "/ws/src/features/auth/auth.ts"),
  msg(4, "assistant", "The first subagent has reported back; waiting for the rest."),
  {
    ...msg(5, "tool", "task · Dispatching 10 parallel fix agents"),
    args: {
      tasks: [{ name: "RateLimiter", description: "Fix rate limiter", agent: "task", task: "Fix rate limiter" }],
    },
  },
  msg(6, "tool", "edit_file", "/ws/src/lib/rate-limiter.ts"),
];

const ASYNC_COMPLETION: Message = {
  seq: 8,
  role: AGENT_STATUS_ROLE,
  text: "",
  ts: null,
  result: { details: { jobs: [{ jobId: "RateLimiter", status: "completed" }] } },
};

try {
  // A collapsed strip from a previous visit would hide the pills this fixture
  // asserts on.
  localStorage.removeItem("thock.chat.runStatusChromeOpen");
} catch {
  // storage unavailable: the strip defaults to open anyway
}


function seed(streaming: boolean, includeCompletion = false) {
  useChatStore.setState({
    bySession: {
      [KEY]: {
        messages: includeCompletion ? [...TURN, ASYNC_COMPLETION] : TURN,
        streaming,
      } as never,
    },
  });
}

useGitStore.setState({
  statusByWorkspace: {
    [WS]: {
      branch: "main",
      staged: [],
      unstaged: [
        { path: "src/features/auth/auth.ts", status: "M", additions: 64, deletions: 12 },
        { path: "src/lib/rate-limiter.ts", status: "M", additions: 38, deletions: 20 },
      ],
      untracked: [],
    },
  },
  // The fixture never touches IPC.
  refresh: async () => {},
});

seed(true);

function Fixture() {
  const [streaming, setStreaming] = useState(true);
  return (
    <div style={{ maxWidth: 768, margin: "40px auto", padding: "0 16px", fontFamily: "sans-serif" }}>
      <div style={{ marginBottom: 16, display: "flex", gap: 8 }}>
        <button data-fixture="turn" onClick={() => { seed(true); setStreaming(true); }}>▶ In progress</button>
        <button data-fixture="done" onClick={() => { seed(false); setStreaming(false); }}>✓ Turn ended</button>
        <button data-fixture="complete" onClick={() => { seed(true, true); setStreaming(true); }}>✓ Background task done</button>
        <span style={{ color: "#a1a1aa", fontSize: 12, alignSelf: "center" }}>
          Click a pill to open its panel; Esc closes it; the square on the right collapses the whole strip (persisted in localStorage)
        </span>
      </div>
      <div style={{ background: "#fff", border: "1px solid #e4e4e7", borderRadius: 12, padding: 16 }}>
        <div style={{ height: 240, color: "#a1a1aa", fontSize: 13 }}>
          Message area (the panel floats above it instead of pushing it down)…
        </div>
        <RunStatusStrip sessionKey={KEY} engine="pi" workspacePath={WS} />
        <div style={{ border: "1px solid #d4d4d8", borderRadius: 12, padding: "10px 12px", color: "#a1a1aa", fontSize: 13 }}>
          Message the agent…
        </div>
      </div>
      <pre id="result" style={{ marginTop: 16, fontSize: 12 }} />
    </div>
  );
}

createRoot(document.getElementById("fixture")!).render(<Fixture />);

const sleep = (ms: number): Promise<void> => {
  const { promise, resolve } = Promise.withResolvers<void>();
  setTimeout(resolve, ms);
  return promise;
};
const checks: string[] = [];
function check(ok: boolean, description: string) {
  if (!ok) throw new Error(description);
  checks.push(description);
}
const subagentPill = () => [...document.querySelectorAll<HTMLButtonElement>('[role="tab"]')]
  .find((element) => element.textContent?.includes(i18n.t("chat.subagentPill")));
async function run() {
  await sleep(50);
  check(subagentPill()?.textContent?.includes("1/2") ?? false,
    "a settled and a running subagent start at 1/2");
  document.querySelector<HTMLButtonElement>('[data-fixture="complete"]')!.click();
  await sleep(50);
  check(subagentPill()?.textContent?.includes("2/2") ?? false,
    "the hidden completion settles the running subagent");
  subagentPill()!.click();
  await sleep(50);
  const panel = document.querySelector('[data-testid="run-status-subagents"]')?.textContent ?? "";
  check(panel.includes(i18n.t("chat.agentStatusDone")) && !panel.includes(i18n.t("chat.agentStatusRunning")),
    "the detail panel reports both subagents as completed");
  document.getElementById("result")!.textContent =
    JSON.stringify({ status: "PASS", checks }, null, 2);
}
run().catch((error) => {
  document.getElementById("result")!.textContent =
    JSON.stringify({ status: "FAIL", error: String(error) }, null, 2);
});
