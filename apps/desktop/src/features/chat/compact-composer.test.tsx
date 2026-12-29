import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import i18n from "@thock/i18n";
import type { AttachmentRef } from "@thock/chat/features/chat/attachment-refs";
import { useComposerActions } from "@thock/chat/features/chat/components/use-composer-actions";
import { useChatStore } from "@thock/chat/features/chat/store";
import { sessionKey, type ActiveSession } from "@thock/chat/features/chat/store/persistence";
import { EMPTY_SESSION } from "@thock/chat/features/chat/store/stream";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const FILE: AttachmentRef = { kind: "file", id: "/tmp/a.txt", name: "a.txt", token: "@a.txt" };
const compactContext = vi.fn(async () => {});
const queueMessage = vi.fn();
const send = vi.fn(async () => {});
const initial = useChatStore.getState();

let root: Root;
let submit: (value: string, sendAt?: number) => void;
function Composer({ chat, streaming, refs }: { chat: ActiveSession; streaming: boolean; refs: AttachmentRef[] }) {
  submit = useComposerActions({
    active: chat,
    sessionKey: sessionKey(chat.engine, chat.sessionId, chat.workspacePath),
    streaming,
    images: [],
    texts: [],
    refs,
    clearImages: () => {},
    importImageFiles: () => {},
    supportsImages: true,
    composerInputRef: { current: null },
  }).submit;
  return null;
}

/** Type `/compact` and send it: what is left in the composer, and the reason. */
async function compact({ sessionId = "s-1", streaming = false, refs = [], can = true }: {
  sessionId?: string | null; streaming?: boolean; refs?: AttachmentRef[]; can?: boolean;
}) {
  const chat: ActiveSession = { engine: "omp", sessionId, workspacePath: "/repo" };
  const key = sessionKey(chat.engine, chat.sessionId, chat.workspacePath);
  useChatStore.setState({
    active: chat,
    openTabs: [chat],
    drafts: { [key]: "/compact" },
    bySession: { [key]: { ...EMPTY_SESSION, streaming } },
    engines: [{ id: "omp", available: true, enabled: true, supportsImages: false, permissions: [], supportsCompact: can }],
    compactContext, queueMessage, send,
  });
  await act(async () => root.render(<Composer chat={chat} streaming={streaming} refs={refs} />));
  await act(async () => submit("/compact"));
  const state = useChatStore.getState();
  return { draft: state.drafts[key] ?? "", error: state.bySession[key]?.error ?? null };
}

beforeEach(() => {
  vi.clearAllMocks();
  root = createRoot(document.createElement("div"));
});
afterEach(async () => {
  await act(async () => root.unmount());
  useChatStore.setState(initial, true);
});

it("refused, it stays in the composer with the reason, also while the agent works", async () => {
  for (const streaming of [false, true]) {
    expect(await compact({ can: false, streaming })).toEqual({ draft: "/compact", error: i18n.t("chat.compactUnsupported") });
    expect(await compact({ refs: [FILE], streaming })).toEqual({ draft: "/compact", error: i18n.t("chat.compactNoAttachments") });
  }
  expect(await compact({ sessionId: null })).toEqual({ draft: "/compact", error: i18n.t("chat.compactEmpty") });
  for (const call of [compactContext, queueMessage, send]) expect(call).not.toHaveBeenCalled();
});

it("waits in the queue while the first answer is on its way", async () => {
  expect(await compact({ sessionId: null, streaming: true })).toEqual({ draft: "", error: null });
  expect(queueMessage).toHaveBeenCalledOnce();
});
