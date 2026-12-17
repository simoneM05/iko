// Open /tests/browser/split-layout.html with the Vite dev server running.
// Verifies panes and tabs (#84) against real DOM layout, in the classic page's
// configuration (tab strip above, no file tabs): dragging a sidebar
// conversation onto the right edge of the single pane must create a second
// pane at half width, Alt+click on the split button must add a pane below with
// a new conversation, closing a pane must give its room back, dragging the
// divider must honor the pointer ratio and clamp at 320px, dragging a tab from
// one pane's row into another's must move it (closing the emptied pane), and
// the layout must be persisted in localStorage (v2). Real SplitLayout +
// SplitDragProvider + drag layer and the real ChatConversation in every pane;
// only the chat store's focusTab and the git store's IPC-backed actions are
// stubbed. No app, no backend, no model.
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import "../../src/index.css";
import "@thock/i18n";
import { useChatStore } from "@thock/chat/features/chat/store";
import { useGitStore } from "@thock/git/features/git/store";
import type { Workspace } from "@thock/ipc";
import type { SessionMeta } from "@thock/ipc";
import {
  SplitDragProvider,
  useDragSource,
} from "@thock/chat/features/chat/split/drag";
import { SessionTabStrip } from "@thock/chat/features/chat/components/SessionTabStrip";
import type { SessionTabItem } from "@thock/chat/features/chat/components/SessionTab";
import { SplitLayout } from "@thock/chat/features/chat/split/SplitLayout";
import { resetSplitSyncForTests, useSplitStore } from "@thock/chat/features/chat/split/store";
import { SPLIT_LAYOUT_KEY } from "@thock/chat/features/chat/split/persist";
import { activeSessionOf, listPanes } from "@thock/chat/features/chat/split/tree";

localStorage.setItem("thock.language", "en");

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// The fixture runs the real i18n (en); buttons are looked up by their visible labels.
const SPLIT_BUTTON = "Split right · Alt+click: split down";
const CLOSE_PANE = "Close pane";

const failures: string[] = [];
const notes: string[] = [];

// The fixture must see page errors itself: otherwise a render error only shows up as "element not found".
window.addEventListener("error", (event) => {
  notes.push(`window error: ${event.message}`);
});
window.addEventListener("unhandledrejection", (event) => {
  notes.push(`unhandled rejection: ${String((event as PromiseRejectionEvent).reason)}`);
});
const nativeConsoleError = console.error.bind(console);
console.error = (...args: unknown[]) => {
  notes.push(`console.error: ${args.map((arg) => String(arg)).join(" ")}`.slice(0, 400));
  nativeConsoleError(...args);
};

function check(condition: boolean, label: string) {
  if (condition) notes.push(`ok   ${label}`);
  else failures.push(label);
}

function near(actual: number, expected: number, tolerance: number) {
  return Math.abs(actual - expected) <= tolerance;
}

const SESSION_A = { engine: "claude", sessionId: "aaa-111", workspacePath: "/ws/a" };
const SESSION_B = { engine: "claude", sessionId: "bbb-222", workspacePath: "/ws/a" };

function meta(sessionId: string, title: string): SessionMeta {
  return {
    engine: "claude",
    sessionId,
    workspacePath: "/ws/a",
    filePath: `/ws/a/${sessionId}.jsonl`,
    fileSize: 1,
    fileMtimeMs: 1,
    title,
    preview: "",
    createdAt: null,
    updatedAt: Date.now(),
    messageCount: 0,
    pinned: false,
    customTitle: null,
  } as SessionMeta;
}

const SESSION_STATE = {
  messages: [],
  subagentHistory: [],
  nextBefore: null,
  loading: false,
  streaming: false,
  turnStartedAt: null,
  activeModel: null,
  activeEffort: null,
  activeProvider: null,
  usage: null,
  turnUsage: null,
  error: null,
  retry: null,
  compaction: null,
  queue: [],
  interrupted: false,
  planReviewResume: null,
};

/** Sidebar row stand-in: the real drag source hook, same as the real row. */
function DragRow({ sessionId, session }: { sessionId: string; session: typeof SESSION_A }) {
  const startDrag = useDragSource({
    kind: "session",
    session,
    label: sessionId,
  });
  return (
    <button
      type="button"
      data-row={sessionId}
      onPointerDown={(event) => {
        notes.push(`pointerdown on row ${sessionId}`);
        startDrag(event);
      }}
      style={{
        display: "block",
        width: "100%",
        padding: "6px 8px",
        border: "1px solid #ccc",
        borderRadius: 6,
        background: "#fff",
        textAlign: "left",
        cursor: "grab",
      }}
    >
      {sessionId}
    </button>
  );
}

const TABS: SessionTabItem[] = [
  { key: "claude/aaa-111", label: "Session A", streaming: false, session: SESSION_A },
  { key: "claude/bbb-222", label: "Session B", streaming: false, session: SESSION_B },
];

function Harness() {
  const active = useChatStore((s) => s.active);
  return (
    <SplitDragProvider>
      <div style={{ display: "flex", gap: 8, width: 980, height: 620 }}>
        <div
          style={{ width: 200, display: "flex", flexDirection: "column", gap: 6 }}
          data-fixture-sidebar=""
        >
          <DragRow sessionId="aaa-111" session={SESSION_A} />
          <DragRow sessionId="bbb-222" session={SESSION_B} />
        </div>
        <div style={{ display: "flex", flex: 1, minWidth: 0, flexDirection: "column" }}>
          <SessionTabStrip
            tabs={TABS}
            activeKey="claude/aaa-111"
            onSelect={() => {}}
            onClose={() => {}}
            closeLabel="Close"
            onReorder={() => {}}
          />
          <div
            data-fixture-center=""
            style={{
              position: "relative",
              flex: 1,
              display: "flex",
              flexDirection: "column",
              overflow: "hidden",
              border: "1px solid #ddd",
              borderRadius: 8,
              background: "#fff",
            }}
          >
            <SplitLayout
              active={active}
              engines={[]}
              workspaces={[] as Workspace[]}
              startNewChat={() => {}}
            />
          </div>
        </div>
      </div>
    </SplitDragProvider>
  );
}

function pointer(el: Element, type: string, x: number, y: number) {
  el.dispatchEvent(
    new PointerEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0 }),
  );
}

function centerOf(el: Element) {
  const rect = el.getBoundingClientRect();
  return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
}

function panes() {
  return [...document.querySelectorAll<HTMLElement>("[data-split-pane]")];
}

function sessionIds() {
  const root = useSplitStore.getState().root;
  return listPanes(root).map((pane) => activeSessionOf(pane)?.sessionId ?? null);
}

function paneButton(paneEl: HTMLElement, label: string) {
  return [...paneEl.querySelectorAll<HTMLButtonElement>("button")].find(
    (button) => button.getAttribute("aria-label") === label,
  );
}

async function main() {
  const key = (s: { engine: string; sessionId: string | null; workspacePath: string }) =>
    s.sessionId ? `${s.engine}/${s.sessionId}` : `new:${s.engine}:${s.workspacePath}`;
  useChatStore.setState({
    active: SESSION_A,
    openTabs: [SESSION_A, SESSION_B],
    sessions: [meta("aaa-111", "Session A"), meta("bbb-222", "Session B")],
    engines: [],
    workspaces: [],
    bySession: {
      "claude/aaa-111": { ...SESSION_STATE },
      "claude/bbb-222": { ...SESSION_STATE },
    },
    // Activating a session goes through native IPC: the fixture only switches the store fields.
    focusTab: ((engine: string, sessionId: string | null, workspacePath: string) => {
      notes.push(`focusTab ${engine}/${sessionId}`);
      const tab = { engine, sessionId, workspacePath };
      const { openTabs } = useChatStore.getState();
      useChatStore.setState({
        active: tab,
        openTabs: openTabs.some((t) => key(t) === key(tab)) ? openTabs : [...openTabs, tab],
      });
    }) as never,
    closeTab: ((engine: string, sessionId: string | null, workspacePath: string) => {
      notes.push(`closeTab ${engine}/${sessionId}`);
      const k = key({ engine, sessionId, workspacePath });
      const { openTabs, active } = useChatStore.getState();
      const rest = openTabs.filter((t) => key(t) !== k);
      useChatStore.setState({ openTabs: rest, active: active && key(active) === k ? (rest[0] ?? null) : active });
    }) as never,
  });
  // Git status refresh goes through IPC: silenced in the fixture.
  useGitStore.setState({
    refresh: (async () => {}) as never,
    loadBranches: (async () => {}) as never,
  });
  localStorage.removeItem(SPLIT_LAYOUT_KEY);
  resetSplitSyncForTests();
  useSplitStore.setState({ root: null, activePaneId: null });

  const container = document.getElementById("fixture");
  if (!container) throw new Error("fixture container missing");
  const root = createRoot(container);
  // The real ChatConversation dropdown uses react-router's navigate (the app
  // has a Router; the fixture adds an in-memory one).
  root.render(
    <MemoryRouter>
      <Harness />
    </MemoryRouter>,
  );
  await sleep(150);

  // 1. One pane holding both open conversations; the classic page shows no tab row for a single pane.
  check(panes().length === 1, `one pane (got ${panes().length})`);
  check(
    JSON.stringify(listPanes(useSplitStore.getState().root)[0]?.tabs.length) === "2",
    "both open conversations are tabs of the single pane",
  );
  check(document.querySelectorAll("[data-split-divider]").length === 0, "no divider");
  check(document.querySelectorAll("[data-tab-row]").length === 0, "no tab row with one pane");

  // 2. Drag a sidebar conversation onto the right edge → side-by-side split.
  const rowB = document.querySelector<HTMLElement>('[data-row="bbb-222"]');
  const center = document.querySelector<HTMLElement>("[data-fixture-center]");
  if (!rowB || !center) throw new Error("sidebar row or center missing");
  const centerBox = center.getBoundingClientRect();
  const rowCenter = centerOf(rowB);
  pointer(rowB, "pointerdown", rowCenter.x, rowCenter.y);
  pointer(window, "pointermove", centerBox.right - 20, centerBox.top + centerBox.height / 2);
  await sleep(60);
  check(document.querySelector("[data-split-drop-hint]") !== null, "drop hint shows mid-drag");
  pointer(window, "pointerup", centerBox.right - 20, centerBox.top + centerBox.height / 2);
  await sleep(120);

  check(panes().length === 2, `drag to the right edge splits into two panes (got ${panes().length})`);
  check(
    JSON.stringify(sessionIds()) === JSON.stringify(["aaa-111", "bbb-222"]),
    `left pane keeps A, right pane gets the dragged B, B is not left behind (got ${JSON.stringify(sessionIds())})`,
  );
  const [leftPane, rightPane] = panes();
  if (leftPane && rightPane) {
    const left = leftPane.getBoundingClientRect();
    const right = rightPane.getBoundingClientRect();
    check(
      near(right.left - centerBox.left, centerBox.width / 2, 3),
      `right pane starts at the half-width divider (got ${Math.round(right.left - centerBox.left)} of ${Math.round(centerBox.width / 2)})`,
    );
    check(near(left.width, right.width, 3) && left.top === right.top, "both panes share the same row height and half width");
    check(document.querySelectorAll("[data-tab-row]").length === 2, "each pane has a tab row");
    check(document.querySelectorAll("[data-split-divider]").length === 1, "one divider between the panes");
    const pill = rightPane.querySelector<HTMLElement>('[data-tab-key="claude/bbb-222"]');
    check(pill !== null && pill.getBoundingClientRect().height === 28, "the tab pill is 28px high");
  }
  check(localStorage.getItem(SPLIT_LAYOUT_KEY) !== null, "layout is persisted");

  // 3. Alt+click on the split button → a pane below with a new conversation in the same project.
  const splitButton = paneButton(panes()[1], SPLIT_BUTTON);
  if (!splitButton) throw new Error("split button missing");
  splitButton.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, altKey: true }));
  await sleep(120);
  check(
    JSON.stringify(sessionIds()) === JSON.stringify(["aaa-111", "bbb-222", null]),
    `split down adds a pane with a new conversation (got ${JSON.stringify(sessionIds())})`,
  );

  // 4. Close that pane → back to two panes.
  const closeNew = paneButton(panes()[2], CLOSE_PANE);
  if (!closeNew) throw new Error("close button missing");
  closeNew.click();
  await sleep(120);
  check(
    JSON.stringify(sessionIds()) === JSON.stringify(["aaa-111", "bbb-222"]),
    `closing the new pane returns to the previous two panes (got ${JSON.stringify(sessionIds())})`,
  );

  // 5. Drag the divider: first to 40%, then past the limit to check the minimum pane width.
  const divider = document.querySelector<HTMLElement>("[data-split-divider]");
  if (!divider) throw new Error("divider missing");
  const box = center.getBoundingClientRect();
  async function dragDividerTo(fraction: number) {
    const dividerBox = divider!.getBoundingClientRect();
    pointer(divider!, "pointerdown", dividerBox.left + dividerBox.width / 2, dividerBox.top + dividerBox.height / 2);
    const x = box.left + box.width * fraction;
    const y = box.top + box.height / 2;
    pointer(window, "pointermove", x, y);
    pointer(window, "pointerup", x, y);
    await sleep(120);
  }
  const storedRatio = () => {
    const stored = JSON.parse(localStorage.getItem(SPLIT_LAYOUT_KEY) ?? "{}");
    return stored?.root?.ratio ?? 0;
  };
  await dragDividerTo(0.45);
  check(near(storedRatio(), 0.45, 0.03), `divider drag stores the pointer ratio (got ${storedRatio()})`);
  check(
    near(panes()[0].getBoundingClientRect().width, box.width * 0.45, 4),
    `first pane width follows the dragged ratio (got ${Math.round(panes()[0].getBoundingClientRect().width)} of ${Math.round(box.width * 0.45)})`,
  );
  await dragDividerTo(0.02);
  const expectedMin = 320 / box.width;
  check(
    near(storedRatio(), expectedMin, 0.02),
    `dragging past the edge clamps to the 320px minimum pane (got ${storedRatio()}, min ${expectedMin.toFixed(3)})`,
  );

  // 6. Drag B's tab from the right row into the left row → it moves, the emptied pane closes.
  const tabInRight = panes()[1].querySelector<HTMLElement>('[data-tab-key="claude/bbb-222"]');
  const leftRow = panes()[0].querySelector<HTMLElement>("[data-tab-row]");
  if (!tabInRight || !leftRow) throw new Error("tab or row missing");
  const from = centerOf(tabInRight);
  const rowBox = leftRow.getBoundingClientRect();
  pointer(tabInRight, "pointerdown", from.x, from.y);
  pointer(window, "pointermove", rowBox.right - 60, rowBox.top + rowBox.height / 2);
  await sleep(60);
  pointer(window, "pointerup", rowBox.right - 60, rowBox.top + rowBox.height / 2);
  await sleep(120);
  check(panes().length === 1, `moving the last tab out closes its pane (got ${panes().length})`);
  const stored = JSON.parse(localStorage.getItem(SPLIT_LAYOUT_KEY) ?? "{}");
  check(stored?.version === 2 && stored?.root?.kind === "pane", "the single pane is persisted as v2");

  // 7. Drag a tab from the classic tab strip down into the conversation → same split (horizontal drag still reorders).
  // The drag handler sits on the tab's inner [role="tab"] (the outer element only carries data-tab-key for hit testing).
  const tabB = document.querySelector<HTMLElement>('[data-tab-strip] [data-tab-key="claude/bbb-222"] [role="tab"]');
  const stripBox = document.querySelector<HTMLElement>("[data-tab-strip]")?.getBoundingClientRect();
  if (!tabB || !stripBox) throw new Error("tab strip missing");
  const tabCenter = centerOf(tabB);
  pointer(tabB, "pointerdown", tabCenter.x, tabCenter.y);
  pointer(window, "pointermove", tabCenter.x, stripBox.bottom + 60);
  await sleep(60);
  pointer(window, "pointermove", centerBox.right - 20, centerBox.top + centerBox.height / 2);
  await sleep(60);
  check(document.querySelector("[data-split-drop-hint]") !== null, "dragging a strip tab shows the pane drop hint");
  pointer(window, "pointerup", centerBox.right - 20, centerBox.top + centerBox.height / 2);
  await sleep(120);
  check(
    JSON.stringify(sessionIds()) === JSON.stringify(["aaa-111", "bbb-222"]),
    `dragging a strip tab below the strip splits the conversation area (got ${JSON.stringify(sessionIds())})`,
  );

  const result = document.getElementById("result");
  if (result) {
    result.textContent = `${failures.length === 0 ? "PASS" : `FAIL (${failures.length})`}\n\n${notes.join(
      "\n",
    )}${failures.length > 0 ? `\n\nfailed:\n${failures.map((item) => `- ${item}`).join("\n")}` : ""}`;
  }
  (window as unknown as { __splitFixture?: unknown }).__splitFixture = {
    failures,
    notes,
  };
}

main().catch((error: unknown) => {
  const result = document.getElementById("result");
  if (result)
    result.textContent = `THREW\n\n${String(error)}\n\nfailed (${failures.length}):\n${failures.map((item) => `- ${item}`).join("\n")}\n\n${notes.join("\n")}`;
  // eslint-disable-next-line no-console
  console.error(error);
});
