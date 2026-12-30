// Open /tests/browser/auto-compact-curtain.html with the Vite dev server
// running. Static acceptance for the compaction "curtain": the host's own
// scheduling rows must never render as bubbles — the "/compact" row becomes
// one line across the chat that survives the compaction ending, and the
// resume nudge disappears entirely (the reply it triggers is the visible
// part). An engine-reported mid-turn compaction has no row behind it and
// mounts the same line at the tail. The buttons switch the session state; the
// readout reports what the DOM actually shows, so a leaked bubble or a
// missing/lost line reads as FAIL. No model, no IPC, no saved conversation.
import { useEffect, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import "../../src/index.css";
import i18n from "@thock/i18n";
import type { Message } from "@thock/ipc";
import { EMPTY_SESSION, type SessionState } from "@thock/chat/features/chat/store/stream";
import { COMPACT_SUMMARY_ROLE } from "@thock/chat/features/chat/internal-rows";
import { MessageTimeline } from "@thock/chat/features/chat/components/MessageTimeline";

const RESUME = i18n.t("chat.autoCompactResume");

/** One settled turn, then the two host rows the auto-compaction writes:
 *  the command it runs and the nudge it sends to pick the task back up. */
const MESSAGES: Message[] = [
  { seq: 1, role: "user", text: "Read that file, please", ts: null },
  { seq: 2, role: "assistant", text: "Done reading: the file is a configuration guide.", ts: null },
  { seq: 3, role: "user", text: "/compact", ts: null },
  { seq: 4, role: "user", text: RESUME, ts: null },
  { seq: 5, role: "assistant", text: "Picking up where we left off.", ts: null },
];

/** The same chat read back from Claude's transcript: the summary it wrote. */
const REOPENED: Message[] = [
  ...MESSAGES.slice(0, 2),
  {
    seq: 3,
    role: COMPACT_SUMMARY_ROLE,
    text: "This session is being continued from a previous conversation.\n\n## What was asked\n\nRead the file and list its settings.\n\n- `port`: 5173\n- `host`: localhost",
    ts: null,
  },
  MESSAGES[4],
];

/** Two compactions that did not end well. */
const NOT_COMPACTED: Message[] = [
  ...MESSAGES.slice(0, 2),
  { ...MESSAGES[2], notCompacted: "failed" },
  MESSAGES[4],
  { seq: 6, role: "user", text: "/compact", ts: null, notCompacted: "stopped" },
];

type Mode = "idle" | "host" | "engine" | "resume" | "reopened" | "ended-badly";

const MODES: { mode: Mode; label: string }[] = [
  { mode: "idle", label: "Idle (no compaction)" },
  { mode: "host", label: "Host compacting" },
  { mode: "engine", label: "Engine compacting" },
  { mode: "resume", label: "Resume turn" },
  { mode: "reopened", label: "Reopened chat" },
  { mode: "ended-badly", label: "Failed, stopped" },
];

const SETTLED: readonly Mode[] = ["idle", "reopened", "ended-badly"];
const messagesOf = (mode: Mode) =>
  mode === "reopened" ? REOPENED : mode === "ended-badly" ? NOT_COMPACTED
    // While the host compacts nothing came after the command yet.
    : mode === "host" ? MESSAGES.slice(0, 3) : MESSAGES;

function stateFor(mode: Mode): SessionState {
  return {
    ...EMPTY_SESSION,
    messages: messagesOf(mode),
    streaming: !SETTLED.includes(mode),
    turnStartedAt: Date.now() - 3_000,
    compaction:
      mode === "host"
        ? { automatic: false, startedAt: Date.now(), trigger: "threshold" }
        : mode === "engine"
          ? { automatic: true, startedAt: Date.now() }
          : null,
  };
}

interface Readout {
  storedRows: number;
  bubbles: string[];
  lines: number;
  states: string[];
  leakedCompact: boolean;
  leakedResume: boolean;
  thinking: boolean;
  pass: boolean;
}

/** Expected lines: the stored /compact row always, moving while the host
 *  compacts; the engine's own mid-turn compaction adds one at the tail. */
const EXPECTED_STATES: Record<Mode, string[]> = {
  idle: ["done"],
  host: ["running"],
  engine: ["done", "running"],
  resume: ["done"],
  reopened: ["done"],
  "ended-badly": ["failed", "stopped"],
};

function Harness() {
  const [mode, setMode] = useState<Mode>("host");
  const [readout, setReadout] = useState<Readout | null>(null);
  const session = useMemo(() => stateFor(mode), [mode]);

  useEffect(() => {
    const read = () => {
      const root = document.getElementById("fixture")!;
      const bubbles = [...root.querySelectorAll(".bg-bubble-user")].map(
        (el) => (el.textContent ?? "").trim(),
      );
      const lines = [...root.querySelectorAll<HTMLElement>('[data-testid="compaction-line"]')];
      const states = lines.map((line) => line.dataset.state ?? "");
      const leakedCompact = bubbles.some((text) => text.startsWith("/compact"));
      const leakedResume = bubbles.some((text) => text.includes(RESUME));
      const next: Readout = {
        storedRows: messagesOf(mode).length,
        bubbles,
        lines: lines.length,
        states,
        leakedCompact,
        leakedResume,
        thinking: (root.textContent ?? "").includes(i18n.t("chat.live.waiting_model")),
        pass: states.join() === EXPECTED_STATES[mode].join() && !leakedCompact && !leakedResume,
      };
      // The virtualizer mounts its rows a frame or two after the first paint,
      // so a once-per-mode read would sample an empty timeline.
      setReadout((current) =>
        current && JSON.stringify(current) === JSON.stringify(next) ? current : next,
      );
    };
    read();
    const timer = window.setInterval(read, 250);
    return () => window.clearInterval(timer);
  }, [mode]);

  return (
    <div className="flex h-[900px] flex-col bg-background-primary-default text-text-primary">
      <div className="flex items-center gap-2 border-b border-border-button-default px-3 py-2">
        <span className="text-caption-1-medium text-text-secondary">
          Component fixture (renders only the message curtain, not the full GUI)
        </span>
        {MODES.map(({ mode: value, label }) => (
          <button
            key={value}
            type="button"
            data-testid={`mode-${value}`}
            onClick={() => setMode(value)}
            className={`rounded-md border border-border-button-default px-2 py-1 text-caption-1-medium ${
              mode === value ? "bg-background-tertiary-default" : "cursor-pointer"
            }`}
          >
            {label}
          </button>
        ))}
        <span data-testid="verdict" className="ml-auto text-caption-1-medium">
          {readout ? (readout.pass ? "PASS" : "FAIL") : "…"}
        </span>
      </div>
      <div className="flex min-h-0 flex-1 flex-col">
        <MessageTimeline
          session={session}
          streaming={session.streaming}
          onLoadEarlier={() => {}}
          workspacePath="/ws"
        />
      </div>
      <pre
        data-testid="readout"
        className="max-h-[220px] overflow-auto border-t border-border-button-default bg-background-tertiary-default px-3 py-2 text-caption-1-regular"
      >
        {JSON.stringify(readout, null, 2)}
      </pre>
    </div>
  );
}

// The app's canvas colour, so the preview does not read as a blank page.
document.body.className = "bg-background-primary-default text-text-primary";
createRoot(document.getElementById("fixture")!).render(<Harness />);
