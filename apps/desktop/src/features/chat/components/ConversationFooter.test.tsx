import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "@thock/i18n";
import { ipc } from "@thock/ipc";
import { showNewChat } from "@thock/chat/features/chat/new-chat-cue";
import { useChatStore } from "@thock/chat/features/chat/store";
import { sessionKey } from "@thock/chat/features/chat/store/persistence";
import { EMPTY_SESSION } from "@thock/chat/features/chat/store/stream";
import {
  setAutoCompactEnabled,
  setAutoCompactThreshold,
} from "@thock/chat/features/chat/auto-compact-context";
import { ConversationFooter } from "@thock/chat/features/chat/components/ConversationFooter";

vi.mock("@thock/ipc", () => ({
  ipc: {
    sendMessage: vi.fn(async () => ({ runId: "run-1", sessionId: null })),
    interruptSession: vi.fn(async () => true),
    closeIdleProcess: vi.fn(async () => {}),
    rememberSessionModel: vi.fn(async () => {}),
    rememberSessionEffort: vi.fn(async () => {}),
    listSessions: vi.fn(async () => []),
    listArchivedSessions: vi.fn(async () => []),
    listPlanReviews: vi.fn(async () => []),
    archiveSession: vi.fn(async () => {}),
    restoreSession: vi.fn(async () => {}),
    loadSessionPage: vi.fn(async () => ({ messages: [], nextBefore: null, subagentHistory: [] })),
    deleteSession: vi.fn(async () => {}),
    getAppSettings: vi.fn(async () => ({})),
    updateAppSettings: vi.fn(async () => {}),
    rescanSessions: vi.fn(async () => {}),
  },
}));
vi.mock("@thock/ipc/events", () => ({
  listenEngineEvents: vi.fn(async () => () => {}),
  listenSessionsChanged: vi.fn(async () => () => {}),
}));
// The footer's heavy children are irrelevant here; only its compaction
// orchestration and the props handed to StatusBar are under test.
const statusBarProps = vi.hoisted(() => ({ current: null as Record<string, unknown> | null }));
vi.mock("@thock/chat/components/application/ai-chat/ai-chat-composer", () => ({
  Composer: () => null,
  StatusBar: (props: Record<string, unknown>) => {
    statusBarProps.current = props;
    return null;
  },
}));
vi.mock("@thock/chat/components/application/ai-chat/message-queue", () => ({
  MessageQueue: () => null,
  QueueSummary: () => null,
}));
vi.mock("@thock/chat/features/chat/components/RunStatusStrip", () => ({ RunStatusStrip: () => null }));
vi.mock("@thock/chat/features/chat/components/QuestionDock", () => ({
  QuestionDock: () => null,
  usePendingQuestion: () => null,
}));
vi.mock("@thock/chat/features/chat/components/PlanReviewDock", () => ({
  PlanReviewDock: () => null,
  usePendingPlanReview: () => null,
}));
vi.mock("@thock/chat/features/chat/new-chat-cue", () => ({ showNewChat: vi.fn() }));
vi.mock("@thock/chat/features/chat/components/use-composer-file-drop", () => ({
  useComposerFileDrop: () => ({ dropRef: { current: null }, isDragOver: false }),
}));

const WS = "/tmp/ws";
// An engine that waits to be asked: Claude Code sums up by itself.
const TAB_A = { engine: "omp", sessionId: "s-a", workspacePath: WS };
const TAB_B = { engine: "omp", sessionId: "s-b", workspacePath: WS };
const KEY_A = sessionKey(TAB_A.engine, TAB_A.sessionId, TAB_A.workspacePath);
const KEY_B = sessionKey(TAB_B.engine, TAB_B.sessionId, TAB_B.workspacePath);

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
const originalCompactContext = useChatStore.getState().compactContext;

function footerProps() {
  return {
    active: TAB_A,
    queue: [],
    onRemoveQueued: () => {},
    onMoveQueued: () => {},
    onSendQueuedNow: () => {},
    imageError: null,
    branchError: null,
    onDismissImageError: () => {},
    onDismissBranchError: () => {},
    previews: {},
    references: [],
    texts: [],
    onPasteText: () => false,
    onChangeText: () => {},
    onRemoveAttachment: () => {},
    draft: "",
    onDraftChange: () => {},
    onSubmit: () => {},
    sendShortcut: "enter",
    onStop: () => {},
    streaming: false,
    noEnabledEngines: false,
    composerInputRef: { current: null },
    addMenu: null,
    cliMenu: null,
    permissionMenu: null,
    supportsImages: false,
    onPasteImages: () => {},
    sessionUsage: { input: 90 },
    contextMax: 100,
    branch: undefined,
    branches: undefined,
    branchRepoName: undefined,
    onBranchSelect: () => {},
    onBranchCreate: () => {},
  };
}

beforeEach(async () => {
  localStorage.clear();
  await i18n.changeLanguage("it");
  useChatStore.setState({
    openTabs: [TAB_A, TAB_B],
    active: TAB_A,
    bySession: {
      [KEY_A]: { ...EMPTY_SESSION },
      [TAB_B.engine + "/" + TAB_B.sessionId]: { ...EMPTY_SESSION },
    },
    streamingByKey: {},
    sessions: [],
    compactContext: originalCompactContext,
  });
  // Arm threshold auto-compaction for session A only.
  setAutoCompactEnabled(KEY_A, true);
  setAutoCompactThreshold(KEY_A, 50);
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  container.remove();
  useChatStore.setState({ compactContext: originalCompactContext });
  vi.restoreAllMocks();
});

describe("ConversationFooter auto-compact", () => {
  it("sums up past the threshold and leaves it there: no message is sent in the user's name", async () => {
    const compactSpy = vi.fn(async () => {});
    useChatStore.setState({ compactContext: compactSpy as never });
    const sendSpy = vi.spyOn(useChatStore.getState(), "send");
    await act(async () => root.render(<ConversationFooter {...footerProps()} />));
    expect(compactSpy).toHaveBeenCalledExactlyOnceWith(KEY_A, { trigger: "threshold" });
    expect(sendSpy).not.toHaveBeenCalled();
    expect(ipc.sendMessage).not.toHaveBeenCalled();
  });

  it("does not start another one on the old figure, after one asked for from the queue", async () => {
    const compactSpy = vi.fn(async () => {});
    useChatStore.setState({
      compactContext: compactSpy as never,
      bySession: { [KEY_A]: { ...EMPTY_SESSION, streaming: true, compaction: { automatic: false, startedAt: 1, trigger: "manual" } } },
    });
    await act(async () => root.render(<ConversationFooter {...footerProps()} streaming />));
    await act(async () => {
      useChatStore.setState({ bySession: { [KEY_A]: { ...EMPTY_SESSION } } });
      root.render(<ConversationFooter {...footerProps()} />);
    });
    expect(compactSpy).not.toHaveBeenCalled();
    // It grew past the level already tried: a new attempt.
    await act(async () => root.render(<ConversationFooter {...footerProps()} sessionUsage={{ input: 97 }} />));
    expect(compactSpy).toHaveBeenCalledOnce();
  });

  it("leaves Claude Code to do it while it works", async () => {
    const claude = { ...TAB_A, engine: "claude" };
    const key = sessionKey("claude", TAB_A.sessionId, WS);
    setAutoCompactEnabled(key, true);
    setAutoCompactThreshold(key, 50);
    const compactSpy = vi.fn(async () => {});
    useChatStore.setState({ compactContext: compactSpy as never, openTabs: [claude], active: claude });
    await act(async () => root.render(<ConversationFooter {...footerProps()} active={claude} />));
    expect(compactSpy).not.toHaveBeenCalled();
  });
});

describe("ConversationFooter with an agent that cannot sum up", () => {
  it("does not try past the threshold, and says so on the controls", async () => {
    const compactSpy = vi.fn(async () => {});
    useChatStore.setState({
      compactContext: compactSpy as never,
      engines: [{ id: "omp", available: true, enabled: true, supportsImages: false, permissions: [], supportsCompact: false }],
    });
    try {
      await act(async () => root.render(<ConversationFooter {...footerProps()} />));
      expect(compactSpy).not.toHaveBeenCalled();
      expect(statusBarProps.current).toMatchObject({ compactUnsupported: true, canCompact: true });
    } finally {
      useChatStore.setState({ engines: [] });
    }
  });
});

describe("ConversationFooter compaction state is isolated per session", () => {
  it("switching from A mid-compaction to B: B's compact button is enabled, and A still shows compacting on return", async () => {
    const deferredA = Promise.withResolvers<void>();
    const compactSpy = vi.fn((key: string) =>
      key === KEY_A ? deferredA.promise : Promise.resolve(),
    );
    useChatStore.setState({ compactContext: compactSpy as never });

    // Session A crosses its armed threshold on mount; hold that run open.
    await act(async () => {
      root.render(<ConversationFooter {...footerProps()} />);
    });
    expect(compactSpy).toHaveBeenCalledWith(KEY_A, { trigger: "threshold" });
    expect(statusBarProps.current?.compacting).toBe(true);
    expect(statusBarProps.current?.canCompact).toBe(false);

    // Same pane switches to B: the footer is reused, not remounted.
    await act(async () => {
      root.render(<ConversationFooter {...footerProps()} active={TAB_B} />);
    });
    expect(statusBarProps.current?.compacting).toBe(false);
    expect(statusBarProps.current?.canCompact).toBe(true);

    await act(async () => {
      (statusBarProps.current?.onCompactContext as () => void)();
    });
    expect(compactSpy).toHaveBeenCalledWith(KEY_B, { trigger: "manual" });

    // Back on A: its run is still in flight.
    await act(async () => {
      root.render(<ConversationFooter {...footerProps()} />);
    });
    expect(statusBarProps.current?.compacting).toBe(true);
    expect(statusBarProps.current?.canCompact).toBe(false);

    await act(async () => {
      deferredA.resolve();
      await deferredA.promise;
    });
    expect(statusBarProps.current?.compacting).toBe(false);
  });

  it("switching from A mid-compaction to B: B still auto-compacts once past its own threshold", async () => {
    const deferredA = Promise.withResolvers<void>();
    const compactSpy = vi.fn((key: string) =>
      key === KEY_A ? deferredA.promise : Promise.resolve(),
    );
    useChatStore.setState({ compactContext: compactSpy as never });
    setAutoCompactEnabled(KEY_B, true);
    setAutoCompactThreshold(KEY_B, 50);

    await act(async () => {
      root.render(<ConversationFooter {...footerProps()} />);
    });
    expect(compactSpy).toHaveBeenCalledWith(KEY_A, { trigger: "threshold" });

    await act(async () => {
      root.render(<ConversationFooter {...footerProps()} active={TAB_B} />);
    });
    expect(compactSpy).toHaveBeenCalledWith(KEY_B, { trigger: "threshold" });

    await act(async () => {
      deferredA.resolve();
      await deferredA.promise;
    });
  });
});

describe("ConversationFooter tray", () => {
  beforeEach(() => {
    statusBarProps.current = null;
    useChatStore.setState({ compactContext: vi.fn(async () => {}) as never });
  });

  it("the composer and its own row share one tray, with the model and the branch actions passed on", async () => {
    const onBranchCreate = vi.fn();
    await act(async () => {
      root.render(
        <ConversationFooter {...footerProps()} model="opus" permissionMenu="PERM" onBranchCreate={onBranchCreate} />,
      );
    });
    const props = statusBarProps.current!;
    expect(props.model).toBe("opus");
    expect(props.permissionMenu).toBe("PERM");
    expect(props.onBranchCreate).toBe(onBranchCreate);
    expect(container.querySelectorAll("[data-composer-tray]")).toHaveLength(1);
    // The project is in the sidebar, not here.
    expect(props).not.toHaveProperty("folders");
  });

  it("Start again opens a new chat with what the old one knew, and asks no model", async () => {
    const said = (seq: number, role: string, text: string) => ({ seq, role, text, ts: null });
    useChatStore.setState({
      active: TAB_A,
      openTabs: [TAB_A],
      composerAttachments: {},
      bySession: { [KEY_A]: { ...EMPTY_SESSION, messages: [said(1, "user", "the goal"), said(2, "assistant", "half done")] } },
    });
    await act(async () => root.render(<ConversationFooter {...footerProps()} />));
    vi.mocked(ipc.sendMessage).mockClear(); // the compactions above
    const again = statusBarProps.current!.onFreshStart as () => void;
    await act(async () => again());
    await act(async () => again());

    const state = useChatStore.getState();
    expect(state.active).toMatchObject({ engine: "omp", sessionId: null, workspacePath: WS });
    const texts = state.composerAttachments[sessionKey("omp", null, WS)].texts!;
    expect(texts).toHaveLength(1);
    expect(texts[0].text).toContain("the goal");
    expect(texts[0].text).toContain("half done");
    expect(ipc.sendMessage).not.toHaveBeenCalled();
    expect(showNewChat).toHaveBeenCalledTimes(2); // the cursor goes to the message
  });
});
