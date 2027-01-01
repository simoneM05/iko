import { agentMessage } from "@thock/chat/features/chat/handoff/agent-message";
import { useFilesStore } from "@thock/files/features/files/store";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { formatDuration } from "@thock/chat/features/chat/components/format-duration";
import { MessageRow, MessageTimeline, resolveForkAnchors } from "@thock/chat/features/chat/components/MessageTimeline";
import { buildBotBlock } from "./agent-block";
import { useChatStore } from "@thock/chat/features/chat/store";
import { useBotStore } from "@thock/agents/features/bots/bot-store";
import type { BotConfig, Message } from "@thock/ipc";
import { EMPTY_SESSION, type SessionState } from "@thock/chat/features/chat/store/stream";
import { requestTimelineJump, useTimelineJump } from "@thock/chat/features/chat/timeline-jump";
import { SessionScope } from "@thock/chat/features/chat/split/session-scope";
import { sha256Hex } from "@thock/ipc/sha256";
import i18n from "@thock/i18n";

const searchHarness = vi.hoisted(() => ({
  itemKey: undefined as undefined | ((index: number) => string | number),
  handlers: new Map<string, () => void>(),
  scrollToIndex: vi.fn(),
  scrollMatchIntoView: vi.fn(),
}));

// Word-level scrolling is a no-op in jsdom (no layout); count the calls.
vi.mock("@thock/chat/features/chat/components/timeline-search", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@thock/chat/features/chat/components/timeline-search")>();
  return {
    ...actual,
    scrollMatchIntoView: (...args: Parameters<typeof actual.scrollMatchIntoView>) =>
      searchHarness.scrollMatchIntoView(...args),
  };
});

vi.mock("@thock/workbench/features/shortcuts/runtime", () => ({
  registerShortcutHandler: (name: string, handler: () => void) => {
    searchHarness.handlers.set(name, handler);
    return () => searchHarness.handlers.delete(name);
  },
}));

vi.mock("@tanstack/react-virtual", () => ({
  useVirtualizer: (options: { count: number; getItemKey: (index: number) => string | number }) => {
    searchHarness.itemKey = options.getItemKey;
    return {
      getVirtualItems: () => Array.from({ length: options.count }, (_, index) => ({ index, key: index, start: index * 72 })),
      getTotalSize: () => options.count * 72,
      measureElement: () => {},
      scrollToIndex: searchHarness.scrollToIndex,
    };
  },
}));

// React's act() environment flag — same setup as Markdown.test.tsx.
const actEnvironment = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
actEnvironment.IS_REACT_ACT_ENVIRONMENT = true;

// jsdom has no ResizeObserver (CollapsibleMessage measures with it); stub
// it the same way CollapsibleMessage.test.tsx does.
class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
vi.stubGlobal("ResizeObserver", ResizeObserverStub);
vi.stubGlobal("IntersectionObserver", ResizeObserverStub);

describe("timeline search within bounded process history", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(async () => {
    await i18n.changeLanguage("en");
    searchHarness.scrollToIndex.mockClear();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
  });

  async function renderTimeline(extraMatches = false) {
    const messages: Message[] = Array.from({ length: 500 }, (_, index) => ({
      seq: index + 1,
      role: "tool",
      text: `Tool ${index} ${[0, 80, 499].includes(index) ? "target🙂" : "plain"}${extraMatches && index === 0 ? " target🙂" : ""}`,
      ts: null,
    }));
    if (extraMatches) messages.unshift({ seq: 0, role: "user", text: "target🙂", ts: null });
    await act(async () => {
      root.render(<MessageTimeline session={{ ...EMPTY_SESSION, messages }} streaming={false} onLoadEarlier={() => {}} workspacePath="/ws" />);
    });
  }

  async function click(label: string) {
    const button = [...container.querySelectorAll<HTMLButtonElement>("button")].find((element) => element.getAttribute("aria-label") === label || element.textContent === label);
    expect(button, label).toBeTruthy();
    await act(async () => button!.click());
  }

  async function search(query: string) {
    if (!container.querySelector('[role="search"] input')) await act(async () => searchHarness.handlers.get("chatSearch")!());
    const input = container.querySelector<HTMLInputElement>('[role="search"] input')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, query);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }

  it("reuses virtual measurements while search and rendering see the current reply", async () => {
    const prompt: Message = { seq: 1, role: "user", text: "continue", ts: null };
    async function render(text: string, live: boolean) {
      const messages = [prompt, { seq: 2, role: "assistant", text, ts: null, live }];
      await act(async () => {
        root.render(<MessageTimeline session={{ ...EMPTY_SESSION, messages }} streaming={live} onLoadEarlier={() => {}} workspacePath="/ws" />);
      });
    }
    await render("Start", true);
    const itemKey = searchHarness.itemKey!;
    expect(itemKey(1)).toBe(2);
    await search("new text");
    await render("Start new text🙂", true);
    expect(container.textContent).toContain("1/1");
    expect(searchHarness.itemKey).toBe(itemKey);
    await render("Start new text🙂new text", false);
    expect(container.textContent).toContain("1/2");
    expect(container.querySelector(".prose-chat")?.textContent).toContain("Start new text🙂new text");
  });

  it("opens a manually collapsed group and navigates matches across its pages", async () => {
    await renderTimeline();
    await click("500 commands");
    await search("target🙂");
    expect(container.querySelector("[data-index] button[aria-expanded]")!.getAttribute("aria-expanded")).toBe("true");
    expect(container.textContent).toContain("Tool 0 target🙂");
    expect(container.textContent).toContain("1/3");
    expect(container.querySelectorAll("li").length).toBeLessThanOrEqual(40);
    await click(i18n.t("files.editorSearch.nextMatch"));
    expect(container.textContent).toContain("Tool 80 target🙂");
    expect(container.textContent).toContain("2/3");
    await click(i18n.t("files.editorSearch.nextMatch"));
    expect(container.textContent).toContain("Tool 499 target🙂");
    await click(i18n.t("files.editorSearch.previousMatch"));
    expect(container.textContent).toContain("Tool 80 target🙂");
    expect(container.querySelectorAll("li").length).toBeLessThanOrEqual(40);
  });

  it("reopens the same single hit after a manual collapse and handles a changed query", async () => {
    await renderTimeline();
    await search("Tool 80 target🙂");
    expect(container.textContent).toContain("Tool 80 target🙂");
    await click("500 commands");
    await click(i18n.t("files.editorSearch.nextMatch"));
    expect(container.querySelector("[data-index] button[aria-expanded]")!.getAttribute("aria-expanded")).toBe("true");
    expect(container.textContent).toContain("Tool 80 target🙂");
    await search("Tool 0 target🙂");
    expect(container.textContent).toContain("Tool 0 target🙂");
    await click(i18n.t("files.editorSearch.close"));
    await search("Tool 499 target🙂");
    expect(container.textContent).toContain("Tool 499 target🙂");
  });

  it("closes the find panel on Escape even when focus is outside it", async () => {
    await renderTimeline();
    await search("target🙂");
    expect(container.querySelector('[role="search"]')).not.toBeNull();
    await act(async () => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
      );
    });
    expect(container.querySelector('[role="search"]')).toBeNull();
  });

  it("maps occurrences rather than item counts after matches in an earlier row", async () => {
    await renderTimeline(true);
    await search("target🙂");
    expect(container.textContent).toContain("1/5");
    await click(i18n.t("files.editorSearch.nextMatch"));
    expect(container.textContent).toContain("2/5");
    expect(container.textContent).toContain("Tool 0 target🙂 target🙂");
    await click(i18n.t("files.editorSearch.nextMatch"));
    expect(container.textContent).toContain("3/5");
    expect(container.textContent).toContain("Tool 0 target🙂 target🙂");
    await click(i18n.t("files.editorSearch.nextMatch"));
    expect(container.textContent).toContain("4/5");
    expect(container.textContent).toContain("Tool 80 target🙂");
    expect(container.querySelectorAll("li").length).toBeLessThanOrEqual(40);
  });
});

describe("timeline search word scrolling", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(async () => {
    await i18n.changeLanguage("en");
    searchHarness.scrollMatchIntoView.mockClear();
    class FakeHighlight {
      priority = 0;
      ranges: Range[];
      constructor(...ranges: Range[]) {
        this.ranges = ranges;
      }
    }
    vi.stubGlobal("CSS", { highlights: new Map() });
    vi.stubGlobal("Highlight", FakeHighlight);
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
    vi.stubGlobal("ResizeObserver", ResizeObserverStub);
    vi.stubGlobal("IntersectionObserver", ResizeObserverStub);
  });

  const nextFrames = () => act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 60));
  });

  async function click(label: string) {
    const button = container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
    expect(button, label).toBeTruthy();
    await act(async () => button!.click());
    await nextFrames();
  }

  it("scrolls back to an earlier word after a row it could only locate by row", async () => {
    const messages: Message[] = [
      { seq: 1, role: "user", text: "foo first", ts: null },
      // The link URL holds a "foo" the rendered bubble does not show, so this
      // row's DOM count (1) disagrees with the data count (2).
      { seq: 2, role: "assistant", text: "See [docs](https://x.dev/foo) then foo", ts: null },
    ];
    await act(async () => {
      root.render(<MessageTimeline session={{ ...EMPTY_SESSION, messages }} streaming={false} onLoadEarlier={() => {}} workspacePath="/ws" />);
    });
    await act(async () => searchHarness.handlers.get("chatSearch")!());
    const input = container.querySelector<HTMLInputElement>('[role="search"] input')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "foo");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await nextFrames();
    expect(container.textContent).toContain("1/3");
    expect(searchHarness.scrollMatchIntoView).toHaveBeenCalledTimes(1);

    await click(i18n.t("files.editorSearch.nextMatch"));
    expect(container.textContent).toContain("2/3");
    // Row-level only: no word is guessed in the mismatched row.
    expect(searchHarness.scrollMatchIntoView).toHaveBeenCalledTimes(1);

    await click(i18n.t("files.editorSearch.previousMatch"));
    expect(container.textContent).toContain("1/3");
    expect(searchHarness.scrollMatchIntoView).toHaveBeenCalledTimes(2);
  });
});

describe("jump to a message picked in the search palette", () => {
  let container: HTMLDivElement;
  let root: Root;
  const loadEarlier = vi.fn();
  const page = (from: number, texts: string[]): Message[] =>
    texts.map((text, i) => ({ seq: from + i, role: i % 2 ? "assistant" : "user", text, ts: null }));
  const snippet = (before: string, marked: string, after: string) => [
    { text: `…${before}`, marked: false }, { text: marked, marked: true }, { text: `${after}…`, marked: false },
  ];

  beforeEach(async () => {
    await i18n.changeLanguage("en");
    loadEarlier.mockClear();
    useTimelineJump.setState({ jump: null });
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
  });

  const show = (state: Partial<SessionState>, visible = true) => act(async () => {
    root.render(
      <SessionScope session={{ engine: "claude", sessionId: "s1", workspacePath: "/ws" }}>
        <MessageTimeline session={{ ...EMPTY_SESSION, ...state }} streaming={false} onLoadEarlier={loadEarlier} workspacePath="/ws" visible={visible} />
      </SessionScope>,
    );
  });
  const findBar = () => container.querySelector<HTMLInputElement>('[role="search"] input');
  const recent = page(200, ["deploy now", "the deploy is done", "deploy again later"]);

  it("opens the find bar on the picked message, not on the first one with the word", async () => {
    await show({ messages: recent });
    await act(async () => requestTimelineJump("claude/s1", "deploy", snippet("the ", "deploy", " is\n done")));
    expect(findBar()!.value).toBe("deploy");
    expect(container.textContent).toContain("2/3");
    expect(useTimelineJump.getState().jump).toBeNull();
    expect(loadEarlier).not.toHaveBeenCalled();
  });

  it("loads earlier pages until the message is there, and only then moves", async () => {
    const jump = () => requestTimelineJump("claude/s1", "deploy", snippet("first ", "deploy", " ever"));
    await show({ messages: recent, nextBefore: 200 });
    await act(async () => jump());
    expect(loadEarlier).toHaveBeenCalledTimes(1);
    await show({ messages: recent, nextBefore: 200, loading: true });
    expect(findBar()).toBeNull();
    const middle = [...page(100, ["nothing", "deploy in the middle"]), ...recent];
    await show({ messages: middle, nextBefore: 100 });
    expect(loadEarlier).toHaveBeenCalledTimes(2);
    expect(findBar()).toBeNull();
    await show({ messages: [...page(1, ["the first deploy ever", "ok"]), ...middle], nextBefore: null });
    expect(container.textContent).toContain("1/5");
  });

  it("stops when a page fails to load, instead of asking for it forever", async () => {
    await show({ messages: recent, nextBefore: 200 });
    await act(async () => requestTimelineJump("claude/s1", "deploy", snippet("first ", "deploy", " ever")));
    await show({ messages: recent, nextBefore: 200, loading: true });
    await show({ messages: recent, nextBefore: 200, loading: false });
    expect(loadEarlier).toHaveBeenCalledTimes(1);
    expect(findBar()!.value).toBe("deploy");
    expect(useTimelineJump.getState().jump).toBeNull();
  });

  it("waits while hidden or empty, and forgets the jump when the user leaves mid-load", async () => {
    await show({ messages: recent, nextBefore: 200 }, false);
    await act(async () => requestTimelineJump("claude/s1", "deploy", snippet("first ", "deploy", " ever")));
    expect(loadEarlier).not.toHaveBeenCalled();
    await show({ messages: [], loading: false });
    expect(useTimelineJump.getState().jump).not.toBeNull();
    await show({ messages: recent, nextBefore: 200 });
    expect(loadEarlier).toHaveBeenCalledTimes(1);
    await show({ messages: recent, nextBefore: 200, loading: true }, false);
    expect(useTimelineJump.getState().jump).toBeNull();
  });

  it("leaves a jump for another conversation alone, and splits words found apart", async () => {
    await show({ messages: recent });
    await act(async () => requestTimelineJump("claude/s2", "again deploy", [
      { text: "deploy", marked: true }, { text: " ", marked: false }, { text: "again", marked: true },
    ]));
    expect(findBar()).toBeNull();
    expect(useTimelineJump.getState().jump).toEqual({ sessionKey: "claude/s2", query: "deploy", excerpt: "deploy again" });
  });
});

describe("formatDuration", () => {
  it("returns null for null, undefined, 0, or negative values", () => {
    expect(formatDuration(null)).toBeNull();
    expect(formatDuration(undefined)).toBeNull();
    expect(formatDuration(0)).toBeNull();
    expect(formatDuration(-100)).toBeNull();
  });

  it("formats seconds under 60 with 1 decimal place", () => {
    expect(formatDuration(500)).toBe("0.5s");
    expect(formatDuration(12340)).toBe("12.3s");
    expect(formatDuration(59900)).toBe("59.9s");
  });

  it("formats minutes and seconds for values >= 60s and < 1h", () => {
    expect(formatDuration(60000)).toBe("1m");
    expect(formatDuration(84000)).toBe("1m24s");
    expect(formatDuration(125000)).toBe("2m5s");
  });

  it("formats hours and minutes for values >= 1h", () => {
    expect(formatDuration(3600000)).toBe("1h");
    expect(formatDuration(3720000)).toBe("1h2m");
    expect(formatDuration(7380000)).toBe("2h3m");
  });
});

describe("user bubble copy affordance", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
  });

  function userMessage(text: string): Message {
    return { seq: 1, role: "user", text, ts: null };
  }

  it("opens a quoted file range from a historical user message", async () => {
    const openFile = vi.spyOn(useFilesStore.getState(), "openFile").mockResolvedValue(undefined);
    try {
      await act(async () => {
        root.render(<MessageRow message={userMessage("./src/has space.ts#L2-L4\n> selected code")} workspacePath="/ws" turnFinal />);
      });
      const link = Array.from(container.querySelectorAll("button"))
        .find((button) => button.textContent === "./src/has space.ts#L2-L4");
      expect(link).toBeDefined();
      await act(async () => link!.click());
      expect(openFile).toHaveBeenCalledWith("/ws/src/has space.ts", { from: 2, to: 4 });
      expect(container.textContent).toContain("> selected code");
    } finally {
      openFile.mockRestore();
    }
  });

  it("draws what another chat wrote as its line, never as the user's bubble", async () => {
    const sent = agentMessage("The prices changed.", { name: "Prices", chat: { engine: "codex", sessionId: "s-9", workspacePath: "/home/me/shop" } });
    await act(async () => root.render(
      <MessageTimeline session={{ ...EMPTY_SESSION, messages: [userMessage(sent)] }} streaming={false} onLoadEarlier={() => {}} workspacePath="/ws" />,
    ));
    expect(container.querySelector(".bg-bubble-user")).toBeNull();
    expect(container.textContent).toContain("Prices");
    expect(container.textContent).not.toContain("message_from_chat");
  });

  it("renders the copy button as a footer after the bubble, not at its left edge", async () => {
    await act(async () => {
      root.render(
        <MessageRow message={userMessage("hello")} workspacePath="/ws" turnFinal />,
      );
    });
    // The user row's only button is the copy affordance (short text does not
    // trigger CollapsibleMessage's expand toggle). aria-label is localized,
    // so don't match on its value.
    const button = container.querySelector<HTMLButtonElement>("button");
    expect(button).not.toBeNull();
    expect(button!.getAttribute("aria-label")).toBeTruthy();
    const bubble = container.querySelector<HTMLDivElement>(".bg-bubble-user");
    expect(bubble).not.toBeNull();
    // Footer placement: the button follows the bubble in document order and
    // is not nested inside it (the old layout sat it in a left side-slot).
    expect(bubble!.compareDocumentPosition(button!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(bubble!.contains(button)).toBe(false);
  });

  it("reveals the user bubble copy button on hover and on keyboard focus", async () => {
    await act(async () => {
      root.render(
        <MessageRow message={userMessage("hello")} workspacePath="/ws" turnFinal />,
      );
    });
    const button = container.querySelector<HTMLButtonElement>("button")!;
    // The user bubble deliberately does **not** keep its action row visible: it
    // shows on hover, and `focus-visible` lights it up too so keyboard Tab can see
    // it. The fork entry is not on this side (it only appears under assistant replies).
    expect(button.className).toContain("opacity-0");
    expect(button.className).toContain("group-hover:opacity-100");
    expect(button.className).toContain("focus-visible:opacity-100");
    // The focus ring only uses focus-visible (ui-ux-spec §3).
    expect(button.className).toContain("focus-visible:ring-2");
  });

  it("keeps long unbroken user content inside the conversation width", async () => {
    await act(async () => {
      root.render(
        <MessageRow message={userMessage("x".repeat(2_000))} workspacePath="/ws" turnFinal />,
      );
    });
    const bubble = container.querySelector<HTMLDivElement>(".bg-bubble-user")!;
    expect(bubble.className).toContain("w-fit");
    expect(bubble.className).toContain("max-w-[80%]");
    expect(bubble.className).toContain("max-md:max-w-[85%]");
    expect(bubble.className).toContain("[overflow-wrap:anywhere]");
    expect(bubble.parentElement?.className).toContain("min-w-0");
    expect(bubble.parentElement?.className).toContain("w-full");
    expect(bubble.firstElementChild?.className).toContain("max-w-full");
  });

  it("omits the button for a whitespace-only message", async () => {
    await act(async () => {
      root.render(
        <MessageRow message={userMessage("   ")} workspacePath="/ws" turnFinal />,
      );
    });
    expect(container.querySelector("button")).toBeNull();
  });

  /// The readout is the first thing that shows a huge prompt side (cache-heavy
  /// turns run into the millions), and it used to stop at "k": 1.5M tokens
  /// rendered as "1503.9k". It shares `formatTokens` now, so the unit rolls.
  it("rolls the per-message token readout past k into M", async () => {
    const heavy: Message = {
      seq: 2,
      role: "assistant",
      text: "done",
      ts: null,
      usage: { input: 1_503_900, output: 2_200 },
    };
    await act(async () => {
      root.render(<MessageRow message={heavy} workspacePath="/ws" turnFinal />);
    });
    const shown = container.textContent ?? "";
    expect(shown).toContain("↑1.5M");
    expect(shown).toContain("↓2.2k");
  });
});

/** design §4.3.1: in the **assistant reply** action area, copy is always visible while
 *  fork appears only on hover / focus, and so does the meta info; the branch icon is
 *  GitFork, not GitBranch (the status bar git switcher already uses the latter). The
 *  user bubble is not always visible and has no fork entry (see user bubble copy affordance). */
describe("assistant message actions", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  const reply: Message = { seq: 2, role: "assistant", text: "The answer", ts: null };

  it("keeps copy visible and offers a fork entry that is not GitBranch", async () => {
    await act(async () => {
      root.render(
        <MessageRow
          message={reply}
          workspacePath="/ws"
          turnFinal
          forkAnchor={resolveForkAnchors([{ seq: 1, role: "user", text: "Question", ts: null }, reply]).get(reply) ?? null}
        />,
      );
    });
    // Select by the stable class hook, not the translated aria-label (it changes with the language).
    const copy = container.querySelector<HTMLButtonElement>(".message-copy-btn");
    expect(copy).not.toBeNull();
    expect(copy!.className).not.toContain("opacity-0");
    const fork = container.querySelector<HTMLButtonElement>(".message-fork-btn");
    expect(fork).not.toBeNull();
    // Both say what they do and stay in sight: an icon that appears on hover was never found.
    expect(fork!.className).not.toContain("opacity-0");
    expect(copy!.textContent).toBe(i18n.t("chat.copy"));
    expect(fork!.textContent).toBe(i18n.t("chat.thread.fork"));
    expect(fork!.querySelector(".icon-git-fork")).not.toBeNull();
    expect(fork!.querySelector(".icon-git-branch")).toBeNull();
  });

  it("keeps history actions usable while only the current turn streams", async () => {
    // Real-device feedback: mid-reply, copy/fork on **past turns** got disabled too
    // (`turnLive` is a session-level flag). The correct meaning is that only "the turn
    // currently being written" is not actionable.
    const renderRow = async (seq: number) => {
      await act(async () => {
        root.render(
          <MessageRow
            message={{ ...reply, seq }}
            workspacePath="/ws"
            turnFinal={false}
            turnLive
            turnStartSeq={5}
            forkAnchor={{ text: "Question", seq: 1, tail: 0 }}
          />,
        );
      });
      return container.querySelector<HTMLButtonElement>(".message-copy-btn")!;
    };

    // Past turn (seq < start of the current turn): enabled.
    expect((await renderRow(2)).disabled).toBe(false);
    // Current turn (seq ≥ start): disabled.
    expect((await renderRow(7)).disabled).toBe(true);
  });

  it("disables copy and fork together while the turn streams", async () => {
    // Spec (ui-ux-spec §3): while streaming, "copy + fork" are disabled together. If
    // copy were missed, clicking it while the reply still grows would only grab half
    // a sentence and immediately show "Copied" — clear success feedback paired with
    // incomplete content.
    await act(async () => {
      root.render(
        <MessageRow
          message={{ ...reply, live: true }}
          workspacePath="/ws"
          turnFinal={false}
          forkAnchor={{ text: "Question", seq: 1, tail: 0 }}
        />,
      );
    });
    const copy = container.querySelector<HTMLButtonElement>(".message-copy-btn");
    expect(copy).not.toBeNull();
    expect(copy!.disabled).toBe(true);
    expect(copy!.className).toContain("disabled:cursor-not-allowed");
    // Disabling the fork button while streaming is covered by "keeps the entry
    // present but disabled while the turn streams" in `fork entry through the real
    // row build`; not asserted again here, since this test has no active session
    // (the engine reason takes precedence over live).
  });

  it("hides the fork entry when the turn's user message is not loaded", async () => {
    // Only an assistant row and no prompt for this turn: better no entry than a guessed fork position.
    await act(async () => {
      root.render(
        <MessageRow message={reply} workspacePath="/ws" turnFinal forkAnchor={resolveForkAnchors([reply]).get(reply) ?? null} />,
      );
    });
    expect(container.querySelector(".message-fork-btn")).toBeNull();
    expect(container.querySelector(".message-copy-btn")).not.toBeNull();
  });

  it("shows the meta readout only on a turn-final reply", async () => {
    await act(async () => {
      root.render(
        <MessageRow
          message={{ ...reply, ts: "2026-10-21T12:00:00.000Z" }}
          workspacePath="/ws"
          turnFinal={false}
          forkAnchor={{ text: "Question", seq: 1, tail: 0 }}
        />,
      );
    });
    // A row that is not final still gets the action entry (buttons visible), but no meta info (time/usage/model).
    expect(container.querySelector(".message-copy-btn")).not.toBeNull();
    expect(container.textContent ?? "").not.toContain("·");
  });
});

/** The fork entry goes through the **real buildRows path** (not a hand-passed turnFinal):
 *  visibility depends only on "can this message be a fork anchor".
 *
 *  The entry **only appears under assistant replies** (the user bubble has no fork
 *  button). `turnFinal` is set on assistant rows only by buildRows' closing scan
 *  (timeline-rows.ts), so it cannot be the gate: the reply you want to fork from is
 *  not necessarily the turn's last segment. Visibility and availability are separate
 *  too: unavailable means greyed out with an explanation, not hidden (design §4.3.1). */
describe("fork entry through the real row build", () => {
  let container: HTMLDivElement;
  let root: Root;
  const TAB = { engine: "claude", sessionId: "s-1", workspacePath: "/ws" };
  const realForkSession = useChatStore.getState().forkSession;
  const conversation: Message[] = [
    { seq: 1, role: "user", text: "Hi, who are you?", ts: null },
    { seq: 2, role: "assistant", text: "Hi, I'm Claude.", ts: null },
  ];

  beforeEach(async () => {
    await i18n.changeLanguage("en");
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    useChatStore.setState({
      active: TAB,
      sessions: [{ ...TAB, title: "Session A" } as never],
      forkingByKey: {},
    });
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    useChatStore.setState({
      active: null,
      sessions: [],
      forkingByKey: {},
      forkSession: realForkSession,
    });
  });

  function spyOnFork() {
    const forkSession = vi.fn(
      async (
        _engine: string,
        _sessionId: string,
        _workspacePath: string,
        _anchor?: { userTextSha256: string; seqHint?: number; tailOccurrence?: number } | null,
      ) => null,
    );
    useChatStore.setState({ forkSession });
    return forkSession;
  }

  async function renderTimeline(streaming = false, messages = conversation) {
    await act(async () => {
      root.render(
        <MessageTimeline
          session={{ ...EMPTY_SESSION, messages }}
          streaming={streaming}
          onLoadEarlier={() => {}}
          workspacePath="/ws"
        />,
      );
    });
  }

  /** The fork entry **only appears under assistant replies** (the user bubble has
   *  none), and there is **one per turn** (on the turn's last assistant segment):
   *  the whole timeline should hold exactly one `.message-fork-btn`. */
  function replyForkButton(): HTMLButtonElement {
    const buttons = container.querySelectorAll<HTMLButtonElement>(".message-fork-btn");
    expect(buttons.length).toBe(1);
    return buttons[0];
  }

  it("offers the fork entry on the assistant reply and forks at that turn", async () => {
    const forkSession = spyOnFork();
    await renderTimeline();

    const fork = replyForkButton();
    expect(fork.disabled).toBe(false);
    expect(fork.getAttribute("aria-disabled")).toBeNull();

    await act(async () => fork.click());
    // Clicking this turn's user prompt = fork from "the end of this turn"; the anchor
    // is this user message's original text (resolveForkAnchors contract: a user
    // row includes itself).
    expect(forkSession).toHaveBeenCalledTimes(1);
    expect(forkSession).toHaveBeenCalledWith("claude", "s-1", "/ws", {
      userTextSha256: sha256Hex("Hi, who are you?"),
      seqHint: 1,
      // Same-text index counted from the end: no identical text after this one ⇒ 0.
      tailOccurrence: 0,
    });
  });

  it("forks the correct repeated prompt after streaming and settling a replacement row", async () => {
    const forkSession = spyOnFork();
    const prefix = [...conversation, { ...conversation[0], seq: 3 }];
    const tail = { ...conversation[1], seq: 4, live: true };
    await renderTimeline(true, [...prefix, tail]);
    await renderTimeline(true, [...prefix, { ...tail, text: "Keep answering" }]);
    await renderTimeline(false, [...prefix, { ...tail, text: "Keep answering🙂", live: false }]);
    const buttons = container.querySelectorAll<HTMLButtonElement>(".message-fork-btn");
    expect(buttons).toHaveLength(2);
    for (const button of buttons) await act(async () => button.click());
    expect(forkSession.mock.calls.map(call => call[3])).toEqual([
      { userTextSha256: sha256Hex(conversation[0].text), seqHint: 1, tailOccurrence: 1 },
      { userTextSha256: sha256Hex(conversation[0].text), seqHint: 3, tailOccurrence: 0 },
    ]);
  });

  it("offers exactly one fork entry per turn, on its final assistant segment", async () => {
    // Real-device feedback: when tool calls split one reply into several segments,
    // each segment got its own fork icon, too dense to read; yet every segment
    // resolves to the **same** anchor, so they only repeated one action.
    const split: Message[] = [
      { seq: 1, role: "user", text: "Track down this issue", ts: null },
      { seq: 2, role: "assistant", text: "Checking the logs first", ts: null },
      { seq: 3, role: "tool", text: "Read", ts: null },
      { seq: 4, role: "assistant", text: "Found it", ts: null },
    ];
    await renderTimeline(false, split);

    const buttons = container.querySelectorAll<HTMLButtonElement>(".message-fork-btn");
    expect(buttons).toHaveLength(1);
    // The entry follows the end of the turn, not one per segment split by tool calls.
    const row = buttons[0].closest<HTMLElement>(".group");
    expect(row?.textContent ?? "").toContain("Found it");
    expect(row?.textContent ?? "").not.toContain("Checking the logs first");
    // Copy too: one under the answer, one under the question; a step has none.
    expect(container.querySelectorAll(".message-copy-btn")).toHaveLength(2);
  });

  it("keeps the entry present but disabled while the turn streams", async () => {
    const forkSession = spyOnFork();
    await renderTimeline(true);

    const fork = replyForkButton();
    // While streaming, **keep the slot + disable** instead of hiding (ui-ux-spec §3):
    // hiding would make a row pop up out of nowhere when the reply ends. The reason
    // for this kind of disable is self-evident, so native disabled is enough.
    expect(fork.disabled).toBe(true);
    expect(fork.className).toContain("disabled:cursor-not-allowed");
    await act(async () => fork.click());
    expect(forkSession).not.toHaveBeenCalled();
    // The timeline has only the reply's entry; the user bubble has no fork button.
    expect(container.querySelectorAll(".message-fork-btn")).toHaveLength(1);
  });

  it("greys the entry for an engine outside the backend allow-list", async () => {
    const forkSession = spyOnFork();
    useChatStore.setState({
      active: { engine: "kimi", sessionId: "s-1", workspacePath: "/ws" },
      sessions: [
        { engine: "kimi", sessionId: "s-1", workspacePath: "/ws" } as never,
      ],
    });
    await renderTimeline();

    const fork = replyForkButton();
    expect(fork.getAttribute("aria-disabled")).toBe("true");
    expect(fork.getAttribute("title")).toBe(i18n.t("chat.forkUnavailableEngine"));
    await act(async () => fork.click());
    expect(forkSession).not.toHaveBeenCalled();
  });

  it("marks the entry busy with the wait cursor while a fork is in flight", async () => {
    const forkSession = spyOnFork();
    useChatStore.setState({ forkingByKey: { "claude/s-1": true } });
    await renderTimeline();

    const fork = replyForkButton();
    // "In progress" and "precondition not met" are two different disables
    // (ui-ux-spec §3): the waiting state uses cursor-wait, which must not be used to
    // say "you haven't met the precondition yet".
    expect(fork.disabled).toBe(true);
    expect(fork.className).toContain("disabled:cursor-wait");
    await act(async () => fork.click());
    expect(forkSession).not.toHaveBeenCalled();
  });
});

describe("settled response check record", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(async () => {
    await i18n.changeLanguage("en");
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
  });

  function settledMessage(): Message {
    return {
      seq: 2,
      role: "assistant",
      text: "ok",
      ts: null,
      model: "gpt-6-astra",
      effort: "max",
      responseCheck: {
        requested: { model: "gpt-6-astra", effort: "max" },
        served: { model: "gpt-5.6-luna", effort: "low" },
      },
    };
  }

  it("keeps the check available after the turn ends", async () => {
    await act(async () => {
      root.render(
        <MessageRow message={settledMessage()} workspacePath="/ws" turnFinal />,
      );
    });
    const badge = container.querySelector<HTMLButtonElement>(
      'button[aria-label^="Response check"]',
    );
    expect(badge).not.toBeNull();
    expect(badge!.getAttribute("aria-label")).toBe("Response check: differs from the response");
    // Hover-revealed together with the rest of the meta row.
    expect(container.textContent).toContain("Model gpt-6-astra");
  });

  it("shows no badge for a message with no recorded check", async () => {
    await act(async () => {
      root.render(
        <MessageRow
          message={{ seq: 2, role: "assistant", text: "ok", ts: null, model: "gpt-6-astra" }}
          workspacePath="/ws"
          turnFinal
        />,
      );
    });
    expect(container.querySelector('button[aria-label^="Response "]')).toBeNull();
  });

  it("keeps the footer on the reply when a card is the newest row", async () => {
    // A denied tool leaves a grant card after the reply; the card renders its
    // own chrome and must not steal the footer slot from the assistant row.
    const messages: Message[] = [
      { seq: 1, role: "user", text: "go", ts: null },
      {
        seq: 2,
        role: "assistant",
        text: "ok",
        ts: null,
        model: "gpt-6-astra",
        responseCheck: {
          requested: { model: "gpt-6-astra", effort: "max" },
          served: { model: "gpt-6-astra", effort: "max" },
        },
      },
      {
        seq: 3,
        role: "grant",
        text: "",
        ts: null,
        path: "S:\\ws\\package.json",
        grant: { status: "pending", dir: "S:\\ws" },
      },
    ];
    await act(async () => {
      root.render(
        <MessageTimeline
          session={{ ...EMPTY_SESSION, messages }}
          streaming={false}
          onLoadEarlier={() => {}}
          workspacePath="/ws"
        />,
      );
    });
    const badge = container.querySelector<HTMLButtonElement>(
      'button[aria-label^="Response check"]',
    );
    expect(badge).not.toBeNull();
    expect(badge!.getAttribute("aria-label")).toBe("Response check: matches the response");
  });
});

describe("user bubble agent badge", () => {
  let container: HTMLDivElement;
  let root: Root;
  const realGetContext = HTMLCanvasElement.prototype.getContext;

  beforeEach(() => {
    // jsdom has no 2D context. The engine skips its loop when getContext
    // returns null, but jsdom would also log the missing implementation.
    HTMLCanvasElement.prototype.getContext = (() =>
      null) as typeof HTMLCanvasElement.prototype.getContext;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    HTMLCanvasElement.prototype.getContext = realGetContext;
    useBotStore.setState({ bots: [], builtInAgents: [], builtInDivisions: [], loaded: false });
  });

  function bot(overrides: Partial<BotConfig> = {}): BotConfig {
    return {
      id: "bot-1",
      slug: "reviewer",
      name: "THOCK PR Review Engineer",
      title: null,
      description: null,
      avatar: { type: "generated", foldShape: "shield", eyes: "angry", hue: 0, saturation: 78 },
      soul: "",
      instructions: "",
      capabilities: { skills: [], tools: [], mcpServers: [] },
      runtime: { kind: "direct", model: null, cwd: null, extraArgs: [], permissionMode: "ask" },
      memory: {
        enabled: true,
        writeApproval: false,
        memoryCharLimit: 2200,
        reviewEnabled: true,
        reviewEveryNTurns: 5,
      },
      source: "custom",
      builtinId: null,
      pinned: false,
      hidden: false,
      schemaVersion: 1,
      createdAt: 0,
      updatedAt: 0,
      ...overrides,
    };
  }

  /** A committed user turn: the bare prompt followed by the frozen block
   *  sendPrompt appends. */
  function messageWithBlock(input: { name?: string; icon?: string; botId?: string }): Message {
    return {
      seq: 1,
      role: "user",
      text: `https://github.com/kitsubi-dev/kitsubi/pull/1895\n\n${buildBotBlock({
        name: input.name ?? "THOCK PR Review Engineer",
        icon: input.icon ?? "",
        botId: input.botId ?? "bot-1",
        body: "You are a review engineer.",
      })}`,
      ts: null,
    };
  }

  async function renderBadge(message: Message) {
    await act(async () => {
      root.render(<MessageRow message={message} workspacePath="/ws" turnFinal />);
    });
    return container.querySelector<HTMLElement>(".text-caption-1-regular");
  }

  it("renders the bot's paper avatar next to the frozen name", async () => {
    useBotStore.setState({ bots: [bot()], loaded: true });
    const badge = await renderBadge(messageWithBlock({}));
    expect(badge?.textContent).toContain("THOCK PR Review Engineer");
    const avatar = badge?.querySelector<HTMLElement>('[data-testid="bot-avatar"]');
    expect(avatar?.dataset.avatarType).toBe("generated");
    expect(avatar?.querySelector("canvas")).not.toBeNull();
  });

  it("follows the live bot when its avatar was edited after the send", async () => {
    useBotStore.setState({ bots: [bot({ avatar: { type: "emoji", value: "🧐" } })], loaded: true });
    const badge = await renderBadge(messageWithBlock({}));
    const avatar = badge?.querySelector<HTMLElement>('[data-testid="bot-avatar"]');
    expect(avatar?.dataset.avatarType).toBe("emoji");
    expect(avatar?.textContent).toBe("🧐");
  });

  it("keeps the recorded emoji when the bot no longer exists", async () => {
    const badge = await renderBadge(messageWithBlock({ icon: "🔍", botId: "deleted" }));
    const avatar = badge?.querySelector<HTMLElement>('[data-testid="bot-avatar"]');
    expect(avatar?.dataset.avatarType).toBe("emoji");
    expect(avatar?.textContent).toBe("🔍");
  });

  it("falls back to a deterministic paper avatar when only an id was recorded", async () => {
    const badge = await renderBadge(messageWithBlock({ botId: "deleted" }));
    const avatar = badge?.querySelector<HTMLElement>('[data-testid="bot-avatar"]');
    expect(avatar?.dataset.avatarType).toBe("generated");
    const label = avatar?.querySelector("canvas")?.getAttribute("aria-label");
    expect(label).toBeTruthy();
    // Same message, same face: the fallback seed is the recorded id, not a
    // random pick that repaints on every mount.
    await renderBadge(messageWithBlock({ botId: "deleted" }));
    expect(
      container.querySelector("canvas")?.getAttribute("aria-label"),
    ).toBe(label);
  });
});

describe("host compaction rows", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(async () => {
    await i18n.changeLanguage("en");
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
  });

  async function renderCompacting(
    messages: Message[],
    compaction: SessionState["compaction"],
    streaming: boolean,
  ) {
    await act(async () => {
      root.render(
        <MessageTimeline
          session={{ ...EMPTY_SESSION, messages, compaction }}
          streaming={streaming}
          onLoadEarlier={() => {}}
          workspacePath="/ws"
        />,
      );
    });
  }

  const lines = () => container.querySelectorAll<HTMLElement>('[data-testid="compaction-line"]');

  it("keeps the compaction as one line in place and drops the resume nudge", async () => {
    const messages: Message[] = [
      { seq: 1, role: "user", text: "Read that file", ts: null },
      { seq: 2, role: "user", text: "/compact", ts: null },
      { seq: 3, role: "user", text: i18n.t("chat.autoCompactResume"), ts: null },
      { seq: 4, role: "assistant", text: "Finished reading the file.", ts: null },
    ];
    // Settled: no compaction running, which is exactly when the line has to
    // stay — it is the transcript's only record of the compaction.
    await renderCompacting(messages, null, false);

    expect(container.textContent).toContain("Read that file");
    // The rows stay in the store (compact-turn detection reads them) and are
    // handled at render time — including on a history page reloaded from the
    // engine's transcript, where only the texts identify them.
    expect(container.textContent).not.toContain("/compact");
    expect(container.textContent).not.toContain(i18n.t("chat.autoCompactResume"));

    expect(lines().length).toBe(1);
    // It ended: the line must not go on saying that it is being done.
    expect(lines()[0].dataset.state).toBe("done");
    expect(lines()[0].textContent).toBe(i18n.t("chat.compactedContext"));
  });

  it.each([
    ["failed", "chat.compactionFailed"],
    ["stopped", "chat.compactionStopped"],
  ] as const)("says that a compaction %s", async (notCompacted, text) => {
    await renderCompacting([{ seq: 1, role: "user", text: "/compact", ts: null, notCompacted }], null, false);
    expect(lines()[0].textContent).toBe(i18n.t(text));
  });

  it("moves only the line of the compaction that is running", async () => {
    await renderCompacting(
      [
        { seq: 1, role: "user", text: "/compact", ts: null },
        { seq: 2, role: "user", text: "continue", ts: null },
        { seq: 3, role: "user", text: "/compact", ts: null },
      ],
      { automatic: false, startedAt: Date.now() - 5_000 },
      true,
    );
    expect([...lines()].map((line) => line.dataset.state)).toEqual(["done", "running"]);
    expect(lines()[1].textContent).toContain(i18n.t("chat.compactingContext"));
    expect(lines()[1].textContent).toMatch(/\d+\.\d+s/);
  });

  it("does not double the line while a host compaction runs", async () => {
    const messages: Message[] = [
      { seq: 1, role: "user", text: "continue", ts: null },
      { seq: 2, role: "user", text: "/compact", ts: null },
    ];
    await renderCompacting(messages, { automatic: false, startedAt: 1 }, true);
    // The row already shows it; the tail must stay quiet instead of adding a
    // second line or the ordinary thinking indicator.
    expect(lines().length).toBe(1);
    expect(lines()[0].dataset.state).toBe("running");
    expect(container.textContent).not.toContain(i18n.t("chat.live.waiting_model"));
  });

  it("mounts the line at the tail for an engine compaction, then returns to the indicator", async () => {
    const messages: Message[] = [{ seq: 1, role: "user", text: "continue", ts: null }];
    await renderCompacting(messages, { automatic: true, startedAt: 1 }, true);
    expect(lines().length).toBe(1);
    expect(container.textContent).not.toContain(i18n.t("chat.live.waiting_model"));

    await renderCompacting(messages, null, true);
    expect(lines().length).toBe(0);
    expect(container.textContent).toContain(i18n.t("chat.live.waiting_model"));
  });

  // A reloaded session re-parses the engine transcript, where Claude Code's
  // compaction summary is a `user` turn the CLI labels with its own role
  // (issue #1603). It is host bookkeeping: one line, never a bubble.
  const SUMMARY_TEXT =
    "This session is being continued from a previous conversation that ran out of context. The summary below covers the earlier portion of the conversation.";

  it("renders a reloaded compaction summary as one line that opens it, not a user bubble", async () => {
    await renderCompacting(
      [
        { seq: 1, role: "__compact_summary__", text: SUMMARY_TEXT, ts: null },
        { seq: 2, role: "assistant", text: "Continuing the previous task.", ts: null },
      ],
      null,
      false,
    );

    expect(lines().length).toBe(1);
    expect(lines()[0].textContent).toBe(i18n.t("chat.compactedContext"));
    expect(container.textContent).not.toContain(SUMMARY_TEXT);

    const open = lines()[0].querySelector("button")!;
    expect(open.getAttribute("aria-expanded")).toBe("false");
    await act(async () => open.click());
    expect(open.getAttribute("aria-expanded")).toBe("true");
    await vi.waitFor(() => expect(lines()[0].textContent).toContain(SUMMARY_TEXT));
  });

  // The role is the identity: a user message that merely quotes the header is
  // still user text, and older CLIs without the marker stay untreated. No
  // string sniffing, so a paste can never be swallowed.
  it("keeps a user message that quotes the summary header as a bubble", async () => {
    await renderCompacting(
      [{ seq: 1, role: "user", text: SUMMARY_TEXT, ts: null }],
      null,
      false,
    );

    expect(lines().length).toBe(0);
    expect(container.textContent).toContain(SUMMARY_TEXT);
  });

  it("keeps the run-activity trigger mounted when an engine compaction starts", async () => {
    const messages: Message[] = [{ seq: 1, role: "user", text: "continue", ts: null }];
    const trigger = () =>
      container.querySelector(`[role="button"][aria-label="${i18n.t("chat.runActivity.open")}"]`);
    await renderCompacting(messages, null, true);
    const before = trigger();
    expect(before?.textContent).toContain(i18n.t("chat.live.waiting_model"));

    // Same node, so an open "current progress" panel stays open and can show
    // the compaction phase instead of closing under the user.
    await renderCompacting(messages, { automatic: true, startedAt: 1 }, true);
    expect(trigger()).toBe(before);
    expect(before?.contains(lines()[0])).toBe(true);
    // The line crosses the whole column, not only the width of its words.
    expect(before?.className).toContain("w-full");
  });
});

describe("chat column width (wide canvas)", () => {
  // The 750px cap reads the column width preset, falling back to 750px.
  const NARROW = "max-w-[var(--chat-column-max-width,750px)]";
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    useChatStore.setState({ wideLayout: false });
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    useChatStore.setState({ wideLayout: false });
  });

  async function render(wide: boolean) {
    useChatStore.setState({ wideLayout: wide });
    await act(async () => {
      root.render(
        <MessageTimeline
          session={{
            ...EMPTY_SESSION,
            messages: [{ seq: 1, role: "user", text: "hi", ts: null }],
          }}
          streaming={false}
          onLoadEarlier={() => {}}
          workspacePath="/ws"
        />,
      );
    });
    return container.querySelector<HTMLElement>("[data-virtual-inner]")!;
  }

  it("keeps the centered 750px column by default", async () => {
    const inner = await render(false);
    expect(inner.className).toContain("mx-auto");
    expect(inner.className).toContain(NARROW);
  });

  it("drops the cap while wide canvas is on, and restores it when switched off", async () => {
    const inner = await render(true);
    expect(inner.className).toContain("w-full");
    expect(inner.className).not.toContain(NARROW);

    // Live toggle: the mounted timeline follows the store slice.
    await act(async () => useChatStore.setState({ wideLayout: false }));
    expect(inner.className).toContain(NARROW);
  });
});

describe("process run fold timing", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(async () => {
    await i18n.changeLanguage("en");
    useChatStore.setState({ thinkingAutoCollapse: true });
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    useChatStore.setState({ thinkingAutoCollapse: true });
  });

  it("keeps a running process open and folds it only when answer text follows", async () => {
    const messages: Message[] = [
      { seq: 1, role: "user", text: "Do it", ts: null },
      { seq: 2, role: "thinking", text: "Looking at the files first", ts: null, live: true },
      { seq: 3, role: "tool", text: "Read", ts: null },
    ];
    const renderSession = async (next: Message[]) => {
      await act(async () => {
        root.render(
          <MessageTimeline
            session={{ ...EMPTY_SESSION, messages: next, streaming: true }}
            streaming
            onLoadEarlier={() => {}}
            workspacePath="/ws"
          />,
        );
      });
    };
    // The run's own header; the head of the thread is not a message row.
    const header = () => container.querySelector("[data-index] button[aria-expanded]");

    await renderSession(messages);
    expect(header()!.getAttribute("aria-expanded")).toBe("true");
    expect(container.textContent).toContain("Looking at the files first");

    // Thinking settled at the tool boundary, but no answer text yet: keep open.
    await renderSession([...messages.slice(0, 2), { ...messages[2] }]);
    expect(header()!.getAttribute("aria-expanded")).toBe("true");
    expect(container.textContent).toContain("Looking at the files first");

    // Assistant text appears after the run: now fold.
    await renderSession([
      ...messages,
      { seq: 4, role: "assistant", text: "Here is my reply", ts: null, live: true },
    ]);
    expect(header()!.getAttribute("aria-expanded")).toBe("false");
    expect(container.textContent).toContain("Here is my reply");

    // The next turn's process run opens; the previous turn's answer text must
    // not keep marking the new run as answered.
    await renderSession([
      ...messages,
      { seq: 4, role: "assistant", text: "Here is my reply", ts: null },
      { seq: 5, role: "user", text: "Change it again", ts: null },
      { seq: 6, role: "thinking", text: "Second round of analysis", ts: null, live: true },
    ]);
    expect(
      [...container.querySelectorAll("[data-index] button[aria-expanded]")].map((button) =>
        button.getAttribute("aria-expanded"),
      ),
    ).toEqual(["false", "true"]);
    expect(container.textContent).toContain("Second round of analysis");
  });
});

describe("scroll position preservation and modal dialog cleanup across tab switches", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  const makeMessages = (count: number): Message[] =>
    Array.from({ length: count }, (_, i) => ({
      seq: i + 1,
      role: i % 2 === 0 ? "user" : "assistant",
      text: `message ${i + 1}`,
      ts: null,
    }));

  function configureScrollBox(el: HTMLDivElement, scrollHeight: number, clientHeight = 500) {
    Object.defineProperty(el, "scrollHeight", { configurable: true, value: scrollHeight });
    Object.defineProperty(el, "clientHeight", { configurable: true, value: clientHeight });
  }

  it("preserves a scrolled-up reading position across keep-alive hide/reveal and starts at tail after LRU unmount", async () => {
    const session: SessionState = { ...EMPTY_SESSION, messages: makeMessages(20) };
    const renderView = async (visible: boolean, nextSession = session) => {
      await act(async () => {
        root.render(
          <MessageTimeline
            session={nextSession}
            streaming={false}
            onLoadEarlier={() => {}}
            workspacePath="/ws"
            visible={visible}
          />,
        );
      });
    };

    await renderView(true);
    const scroller = container.querySelector<HTMLDivElement>(".overflow-y-auto")!;
    configureScrollBox(scroller, 3000, 500);

    // User scrolls up away from the tail to y = 420.
    await act(async () => {
      scroller.dispatchEvent(new WheelEvent("wheel", { deltaY: -120, bubbles: true }));
      scroller.scrollTop = 420;
    });

    // Hide tab (switch away), simulate an external browser reset to 0 while hidden, then reveal.
    await renderView(false);
    scroller.scrollTop = 0;
    await renderView(true);
    expect(scroller.scrollTop).toBe(420);

    // Unmount (simulates LRU eviction) and remount: lands at the tail instead of a stale pixel offset.
    await act(async () => root.render(null));
    await renderView(true);
    const remountedScroller = container.querySelector<HTMLDivElement>(".overflow-y-auto")!;
    configureScrollBox(remountedScroller, 3000, 500);
    await renderView(false);
    await renderView(true);
    expect(remountedScroller.scrollTop).toBe(2500);
  });

  it("closes an open PlanReviewCard modal dialog when the timeline becomes hidden", async () => {
    const planMessage: Message = {
      seq: 1,
      role: "plan_review",
      text: "",
      ts: null,
      planReview: {
        planId: "plan-1",
        engine: "claude",
        sessionId: "s-1",
        workspacePath: "/ws",
        runId: "run-1",
        revision: 1,
        title: "Refactor plan",
        content: "# Refactor\n\nStep 1",
        contentHash: "abc",
        complete: true,
        reviewKind: "native_request",
        nativePlanId: "native-1",
        execPermission: "auto",
        status: "awaiting_review",
        execution: "not_started",
        decision: null,
        decisionIntentAt: null,
        appliedAt: null,
        createdAt: 1,
        updatedAt: 1,
        supersededBy: null,
      },
    };
    const session: SessionState = { ...EMPTY_SESSION, messages: [planMessage] };
    const renderView = async (visible: boolean) => {
      await act(async () => {
        root.render(
          <MessageTimeline
            session={session}
            streaming={false}
            onLoadEarlier={() => {}}
            workspacePath="/ws"
            visible={visible}
          />,
        );
      });
    };

    await renderView(true);
    const viewFullBtn = Array.from(container.querySelectorAll("button")).find((btn) =>
      btn.textContent?.includes(i18n.t("chat.planReviewViewFull")),
    );
    expect(viewFullBtn).toBeDefined();
    await act(async () => {
      viewFullBtn!.click();
    });
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();

    // Hiding the timeline must close/unmount the modal dialog so the page never goes inert.
    await renderView(false);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });
});
