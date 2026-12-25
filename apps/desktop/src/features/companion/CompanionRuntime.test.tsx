import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Message } from "@thock/ipc";

type Handler = (event: { payload: unknown }) => void;
const { handlers, emitTo, navigateToSession, focusAppWindow } = vi.hoisted(() => ({
  handlers: new Map<string, (event: { payload: unknown }) => void>(),
  emitTo: vi.fn(async (_target: string, _event: string, _payload: unknown) => {}),
  navigateToSession: vi.fn(),
  focusAppWindow: vi.fn(async () => {}),
}));
vi.mock("@tauri-apps/api/event", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tauri-apps/api/event")>()),
  emitTo,
  listen: vi.fn(async (name: string, handler: Handler) => {
    handlers.set(name, handler);
    return () => handlers.delete(name);
  }),
}));
vi.mock("@thock/ipc/platform", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@thock/ipc/platform")>()),
  isWeb: false,
}));
vi.mock("@thock/chat/features/chat/notifications", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@thock/chat/features/chat/notifications")>()),
  navigateToSession,
  focusAppWindow,
  getSessionDisplayTitle: (key: string) => `Chat ${key}`,
}));
vi.mock("@thock/ipc", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@thock/ipc")>();
  return {
    ...actual,
    ipc: { ...actual.ipc, getAppSettings: async () => ({}), listCompanions: async () => [], updateCompanion: async () => {} },
  };
});

import { useChatStore } from "@thock/chat/features/chat/store";
import { EMPTY_SESSION } from "@thock/chat/features/chat/store/stream";
import { CompanionRuntime } from "@thock/pet/features/companion/CompanionRuntime";
import { companionState, loadCompanions, updatePrefs } from "@thock/pet/features/companion/companion-store";
import { ACTION_EVENT, READY_EVENT, VIEW_EVENT, type OverlayView } from "@thock/pet/features/companion/overlay-view";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const request: Message = {
  seq: 5, role: "question", text: "", ts: null,
  question: {
    requestId: "req", runId: "run", questions: [], status: "pending",
    permission: { toolName: "Bash", input: { command: "ls" } },
  },
};
const respondToQuestion = vi.fn(async () => {});
const original = useChatStore.getState().respondToQuestion;

let container: HTMLDivElement;
let root: Root;

const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const views = () => emitTo.mock.calls.filter(([, name, view]) => name === VIEW_EVENT && view).map(([, , view]) => view as OverlayView);
const fire = (name: string, payload: unknown) => act(async () => handlers.get(name)?.({ payload }));

beforeEach(async () => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  handlers.clear();
  useChatStore.setState({ bySession: {}, streamingByKey: {}, respondToQuestion });
  await loadCompanions();
  container = document.createElement("div");
  root = createRoot(container);
  await act(async () => root.render(<CompanionRuntime />));
});
afterEach(async () => {
  await act(async () => {
    root.unmount();
    await updatePrefs({ enabled: false, answer: true });
  });
  await vi.advanceTimersByTimeAsync(5000);
  vi.useRealTimers();
  useChatStore.setState({ bySession: {}, streamingByKey: {}, respondToQuestion: original });
});

const turnOn = () => act(async () => void (await updatePrefs({ enabled: true })));

describe("the main window's side of the companion", () => {
  it("listens to nothing and sends nothing while it is off", async () => {
    await act(async () => useChatStore.setState({ streamingByKey: { a: true } }));
    await wait(1000);
    expect(handlers.size).toBe(0);
    expect(emitTo).not.toHaveBeenCalled();
  });

  it("sends the view once the window is ready, and again only when it changes", async () => {
    await turnOn();
    expect(views()).toHaveLength(0);
    await fire(READY_EVENT, null);
    expect(views()).toHaveLength(1);
    expect(views()[0]).toMatchObject({ shown: false, state: "resting" });

    await act(async () => useChatStore.setState({ bySession: { a: { ...EMPTY_SESSION, streaming: true } } }));
    await wait(500);
    expect(views()).toHaveLength(2);
    expect(views()[1]).toMatchObject({ shown: true, state: "working", card: { chat: "a", title: "Chat a" } });
    // Text that streams in changes nothing on the card.
    const text: Message = { seq: 1, role: "assistant", text: "Hello", ts: null };
    await act(async () => useChatStore.setState({ bySession: { a: { ...EMPTY_SESSION, streaming: true, messages: [text] } } }));
    await wait(500);
    expect(views()).toHaveLength(2);
  });

  it("stops listening when it is turned off", async () => {
    await turnOn();
    expect(handlers.size).toBe(2);
    await act(async () => void (await updatePrefs({ enabled: false })));
    expect(handlers.size).toBe(0);
  });

  it("answers the request on the card, unless answering was turned off meanwhile", async () => {
    await turnOn();
    await act(async () => useChatStore.setState({ bySession: { a: { ...EMPTY_SESSION, messages: [request] } } }));
    await fire(READY_EVENT, null);
    const ask = views()[0]!.card!.ask!.id;
    await act(async () => void (await updatePrefs({ answer: false })));
    await fire(ACTION_EVENT, { kind: "answer", ask, decision: "allow" });
    expect(respondToQuestion).not.toHaveBeenCalled();
    await act(async () => void (await updatePrefs({ answer: true })));
    await fire(ACTION_EVENT, { kind: "answer", ask, decision: "allow" });
    expect(respondToQuestion).toHaveBeenCalledWith("a", 5, { decision: "allow" });
  });

  it("opens the chat that was clicked", async () => {
    await turnOn();
    await fire(ACTION_EVENT, { kind: "open", chat: "a" });
    expect(focusAppWindow).toHaveBeenCalledOnce();
    expect(navigateToSession).toHaveBeenCalledWith("a");
    await fire(ACTION_EVENT, { kind: "open", chat: null });
    expect(navigateToSession).toHaveBeenCalledOnce();
  });

  it("turns it off when it was killed", async () => {
    await turnOn();
    await fire(ACTION_EVENT, { kind: "kill" });
    expect(companionState().prefs.enabled).toBe(false);
    expect(handlers.size).toBe(0);
    expect(focusAppWindow).not.toHaveBeenCalled();
  });
});
