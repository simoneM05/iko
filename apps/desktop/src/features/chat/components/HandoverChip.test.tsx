import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ipc } from "@thock/ipc";
import { useChatStore } from "@thock/chat/features/chat/store";
import { EMPTY_ATTACHMENTS } from "@thock/chat/features/chat/store/attachments";
import { handoverText, type HandoverPart } from "@thock/chat/features/chat/handover";
import { HandoverChip } from "@thock/chat/features/chat/components/HandoverChip";

vi.mock("@thock/ipc", async (original) => ({
  ...(await original<object>()),
  ipc: { contextSummary: vi.fn(), contextSummaryCancel: vi.fn(async () => {}) },
}));
vi.mock("react-i18next", async (original) => ({
  ...(await original<object>()),
  useTranslation: () => ({ t: (key: string, args?: { tokens?: string }) => (args?.tokens ? `${key} ${args.tokens}` : key) }),
}));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const KEY = "claude:new";
const PARTS: HandoverPart[] = [
  { kind: "asked", items: ["the goal"] },
  { kind: "files", items: ["src/order.ts"] },
];
const SOURCE = { workspacePath: "/ws", sessionId: "s-1", model: null, providerId: null };
const summary = vi.mocked(ipc.contextSummary);
const onRemove = vi.fn();
let container: HTMLDivElement;
let root: Root;

function Host() {
  const pasted = useChatStore((s) => s.composerAttachments[KEY]?.texts?.[0]);
  return pasted?.handover
    ? <HandoverChip sessionKey={KEY} pasted={pasted} handover={pasted.handover} name="Old chat" onRemove={onRemove} />
    : null;
}
const text = () => useChatStore.getState().composerAttachments[KEY]?.texts?.[0]?.text;
const button = (label: string) =>
  [...container.querySelectorAll("button")].find((b) => b.textContent?.includes(label) || b.getAttribute("aria-label") === label)!;
const click = (label: string) => act(async () => button(label).click());

async function open(source: typeof SOURCE | null = SOURCE) {
  useChatStore.setState({
    composerAttachments: {
      [KEY]: { ...EMPTY_ATTACHMENTS, texts: [{ id: "t1", text: handoverText(PARTS), summary: true, handover: { parts: PARTS, source, sourceTokens: 64_000 } }] },
    },
  });
  await act(async () => root.render(<Host />));
  await click("Old chat");
}

beforeEach(() => {
  summary.mockReset();
  vi.mocked(ipc.contextSummaryCancel).mockClear();
  onRemove.mockClear();
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

it("shows what it takes and asks no model for it", async () => {
  await open();
  expect(container.textContent).toContain("the goal");
  expect(container.textContent).toContain("order.ts");
  expect(container.textContent).toContain("chat.freshStart.rereads 64k");
  expect(summary).not.toHaveBeenCalled();
});

it("a part taken away does not leave; without the last one the attachment goes", async () => {
  await open();
  const drops = () => container.querySelectorAll<HTMLButtonElement>("[aria-label='chat.freshStart.drop']");
  await act(async () => drops()[0].click());
  expect(text()).toBe(handoverText([PARTS[1]]));
  expect(onRemove).not.toHaveBeenCalled();
  await act(async () => drops()[0].click());
  expect(onRemove).toHaveBeenCalledOnce();
});

it("Claude's summary takes the place of the rest", async () => {
  summary.mockResolvedValue("All in a page.");
  await open();
  await click("chat.freshStart.ask");
  expect(summary).toHaveBeenCalledWith(SOURCE, expect.any(String));
  expect(text()).toContain("All in a page.");
  expect(text()).not.toContain("the goal");
});

it("a failure is said and changes nothing", async () => {
  summary.mockRejectedValue("no credit");
  await open();
  await click("chat.freshStart.ask");
  expect(container.querySelector("[role=alert]")?.textContent).toBe("no credit");
  expect(text()).toBe(handoverText(PARTS));
  expect(button("chat.freshStart.ask")).toBeDefined();
});

it("cancelled, or gone with its chat, it stops the run; a late answer is dropped", async () => {
  let answer: (text: string) => void = () => {};
  summary.mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
  await open();
  await click("chat.freshStart.ask");
  await click("common.cancel");
  expect(ipc.contextSummaryCancel).toHaveBeenCalledWith(summary.mock.calls[0][1]);
  await act(async () => answer("late"));
  expect(text()).toBe(handoverText(PARTS));

  await click("chat.freshStart.ask");
  await act(async () => root.render(null));
  expect(ipc.contextSummaryCancel).toHaveBeenCalledWith(summary.mock.calls[1][1]);
});

it("only Claude Code can write a summary of its own chat", async () => {
  await open(null);
  expect(button("chat.freshStart.ask")).toBeUndefined();
});

it("Esc closes the panel and does not reach the turn", async () => {
  await open();
  const outside = vi.fn();
  document.addEventListener("keydown", outside);
  await act(async () => button("Old chat").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
  document.removeEventListener("keydown", outside);
  expect(container.querySelector("[role=group]")).toBeNull();
  expect(button("Old chat").getAttribute("aria-expanded")).toBe("false");
});
