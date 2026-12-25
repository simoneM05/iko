import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { HashRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "@thock/i18n";
import { Composer, StatusBar, type ComposerInputHandle } from "@thock/chat/components/application/ai-chat/ai-chat-composer";
import type { ComposerReference } from "@thock/chat/components/application/ai-chat/file-mention-menu";
import { getProxyQuickToggleAction } from "@thock/chat/components/application/ai-chat/proxy-toggle";
import { ipc, type AppSettings } from "@thock/ipc";
import { resetUiPrefsCache, setUiPref } from "@thock/ui/kit/ui-prefs";
import { extractText, getCaretOffset } from "@thock/chat/components/application/ai-chat/file-tags";
import { clearPromptHistory, recordPrompt } from "@thock/chat/features/chat/prompt-history";
import {
  applyRateLimitsEvent,
  recordTurnCost,
  useUsageLimitsStore,
} from "@thock/chat/features/chat/usage-limits";
import { resetCostBudgetForTests } from "@thock/chat/features/chat/cost-budget";
import type { UsageQuery, UsageRow } from "@thock/ipc/usage";

// The status row reads its conversation's cost from Thock's ledger; by
// default the ledger is empty.
const usageMocks = vi.hoisted(() => ({
  sessionTotal: vi.fn(async (_engine: string, _sessionId: string): Promise<UsageRow[]> => []),
  summary: vi.fn(async (_query: UsageQuery): Promise<UsageRow[]> => []),
}));
vi.mock("@thock/ipc/usage", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@thock/ipc/usage")>()),
  usageSessionTotal: (engine: string, sessionId: string) => usageMocks.sessionTotal(engine, sessionId),
  usageSummary: (query: UsageQuery) => usageMocks.summary(query),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

const PREFILL = "/thock-plugin-creator ";

/**
 * Restoring a draft (external value change) rebuilds the editable's DOM; the
 * browser's insertion point is lost with it, and the following focus() (the
 * creator flow's focusComposerWhenVisible) put the caret back at the start of
 * the content. This pins the fixed landing spot: the end of the text, so the
 * user can keep typing the request right away; the text itself renders
 * verbatim (slash commands no longer have special display logic).
 */
describe("Composer draft restore", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
  });

  /** Render with a controlled value (equivalent to the store draft) and return the editable. */
  async function render(value: string): Promise<HTMLElement> {
    await act(async () => {
      root.render(
        <HashRouter>
          <Composer value={value} onValueChange={() => {}} />
        </HashRouter>,
      );
    });
    const el = container.querySelector<HTMLElement>(".composer-editable");
    expect(el).not.toBeNull();
    return el!;
  }

  it("with a draft at mount, the caret lands at the end of the text", async () => {
    const el = await render(PREFILL);
    expect(extractText(el)).toBe(PREFILL);
    expect(getCaretOffset(el)).toBe(PREFILL.length);
  });

  it("a draft received after mount (plugin center \"Create plugin\") also lands at the end", async () => {
    await render("");
    const el = await render(PREFILL);
    expect(extractText(el)).toBe(PREFILL);
    expect(getCaretOffset(el)).toBe(PREFILL.length);
  });
});

describe("Composer references", () => {
  const PHOTO = { kind: "image" as const, id: "/tmp/a.png", name: "Photo 1", token: "[Photo 1]", detail: "" };
  let container: HTMLDivElement;
  let root: Root;
  let text = "";
  const inputRef: { current: ComposerInputHandle | null } = { current: null };
  const onReferenceOpen = vi.fn();

  function Field({ references }: { references: ComposerReference[] }) {
    const [value, setValue] = useState("see [Photo 1] and [Photo 2]");
    text = value;
    return (
      <Composer value={value} onValueChange={setValue} references={references} inputRef={inputRef} onReferenceOpen={onReferenceOpen} />
    );
  }
  const render = (references: ComposerReference[]) =>
    act(async () => root.render(<HashRouter><Field references={references} /></HashRouter>));
  const chips = () => [...container.querySelectorAll<HTMLElement>(".composer-editable .k-ref")];

  beforeEach(() => {
    onReferenceOpen.mockClear();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
  });

  it("only what is attached is a chip, and follows it as it comes and goes", async () => {
    await render([]);
    expect(chips()).toHaveLength(0);
    await render([PHOTO]);
    expect(chips().map((chip) => chip.textContent)).toEqual(["Photo 1"]);
    await render([]);
    expect(chips()).toHaveLength(0);
    expect(text).toBe("see [Photo 1] and [Photo 2]");
    expect(extractText(container.querySelector<HTMLElement>(".composer-editable")!)).toBe(text);
  });

  it("a chip opens its attachment and keeps the text", async () => {
    await render([PHOTO]);
    await act(async () => chips()[0].click());
    expect(onReferenceOpen).toHaveBeenCalledWith("[Photo 1]", chips()[0]);
    expect(text).toBe("see [Photo 1] and [Photo 2]");
  });

  it("a reference goes in at the caret, apart from the word before it", async () => {
    await render([PHOTO]);
    await act(async () => {
      expect(inputRef.current?.insertReferences(["[Photo 1]"])).toBe(true);
    });
    expect(text).toBe("see [Photo 1] and [Photo 2] [Photo 1] ");
    expect(chips()).toHaveLength(2);
  });
});

describe("Composer undo", () => {
  let container: HTMLDivElement;
  let root: Root;
  let text = "";
  let send: () => void;

  function Field({ conversation }: { conversation: string }) {
    const [drafts, setDrafts] = useState<Record<string, string>>({});
    text = drafts[conversation] ?? "";
    const set = (value: string) => setDrafts((all) => ({ ...all, [conversation]: value }));
    send = () => set("");
    return <Composer conversationKey={conversation} value={text} onValueChange={set} />;
  }
  const show = (conversation: string) =>
    act(async () => root.render(<HashRouter><Field conversation={conversation} /></HashRouter>));
  const field = () => container.querySelector<HTMLElement>(".composer-editable")!;
  const write = (value: string) =>
    act(async () => {
      field().textContent = value;
      field().dispatchEvent(new InputEvent("input", { bubbles: true }));
    });
  const press = (key: string, shiftKey = false) =>
    act(async () => {
      field().dispatchEvent(new KeyboardEvent("keydown", { key, ctrlKey: true, shiftKey, bubbles: true, cancelable: true }));
    });

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
  });

  it("Ctrl+Z takes back and Ctrl+Shift+Z gives back, in the field and in the draft", async () => {
    await show("undo/a");
    await write("first");
    await write("first second");
    await press("z");
    expect(text).toBe("first");
    expect(extractText(field())).toBe("first");
    expect(getCaretOffset(field())).toBe(5);
    await press("Z", true);
    expect(text).toBe("first second");
    await press("z");
    await press("y");
    expect(text).toBe("first second");
  });

  it("the menu of the system does the same", async () => {
    await show("undo/menu");
    await write("words");
    const event = new InputEvent("beforeinput", { inputType: "historyUndo", bubbles: true, cancelable: true });
    await act(async () => void field().dispatchEvent(event));
    expect(event.defaultPrevented).toBe(true);
    expect(text).toBe("");
  });

  it("never brings the text of another conversation, nor what was sent", async () => {
    await show("undo/b");
    await write("only here");
    await show("undo/c");
    await press("z");
    expect(text).toBe("");
    await show("undo/b");
    expect(text).toBe("only here");
    await act(async () => send());
    await press("z");
    expect(text).toBe("");
  });
});

describe("Composer Chinese IME editing and history recall", () => {
  let container: HTMLDivElement;
  let root: Root;
  let editable: HTMLElement;
  const onSubmit = vi.fn();

  function ControlledComposer() {
    const [value, setValue] = useState("");
    return <Composer value={value} onValueChange={setValue} onSubmit={onSubmit} />;
  }

  beforeEach(async () => {
    clearPromptHistory();
    recordPrompt("历史提问");
    onSubmit.mockClear();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root.render(
        <HashRouter>
          <ControlledComposer />
        </HashRouter>,
      );
    });
    editable = container.querySelector<HTMLElement>(".composer-editable")!;
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    clearPromptHistory();
  });

  async function key(key: string, options: KeyboardEventInit = {}) {
    const event = new KeyboardEvent("keydown", {
      bubbles: true,
      cancelable: true,
      key,
      ...options,
    });
    await act(async () => {
      editable.dispatchEvent(event);
    });
    return event;
  }

  it("after history recall and a finished Chinese IME edit, arrow keys do not overwrite the new draft", async () => {
    expect((await key("ArrowUp")).defaultPrevented).toBe(true);
    expect(extractText(editable)).toBe("历史提问");
    await act(async () => {
      editable.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
    });
    expect((await key("ArrowDown", { isComposing: true, keyCode: 229 })).defaultPrevented).toBe(false);
    expect(extractText(editable)).toBe("历史提问");
    await key("n", { isComposing: true, keyCode: 229 });
    await act(async () => {
      editable.textContent = "历史提问你好😀";
      editable.dispatchEvent(new InputEvent("input", {
        bubbles: true,
        inputType: "insertCompositionText",
        isComposing: true,
        data: "你好😀",
      }));
      editable.dispatchEvent(new CompositionEvent("compositionend", {
        bubbles: true,
        data: "你好😀",
      }));
    });
    const event = await key("ArrowDown");
    expect(extractText(editable)).toBe("历史提问你好😀");
    expect(event.defaultPrevented).toBe(false);
  });

  it("candidate confirmation and an immediate send in the same React batch keep the full text", async () => {
    await act(async () => {
      editable.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
      editable.textContent = "完整中文😀";
      editable.dispatchEvent(new InputEvent("input", {
        bubbles: true,
        inputType: "insertCompositionText",
        isComposing: true,
        data: "完整中文😀",
      }));
      editable.dispatchEvent(new CompositionEvent("compositionend", {
        bubbles: true,
        data: "完整中文😀",
      }));
      editable.dispatchEvent(new KeyboardEvent("keydown", {
        bubbles: true,
        cancelable: true,
        key: "Enter",
        keyCode: 229,
      }));
      expect(onSubmit).not.toHaveBeenCalled();
      editable.dispatchEvent(new KeyboardEvent("keydown", {
        bubbles: true,
        cancelable: true,
        key: "Enter",
        keyCode: 13,
      }));
    });
    expect(onSubmit).toHaveBeenCalledExactlyOnceWith("完整中文😀");
    expect(extractText(editable)).toBe("完整中文😀");
  });

  it("plain history navigation still returns to the original draft", async () => {
    await act(async () => recordPrompt("recent prompt"));
    await key("ArrowUp");
    expect(extractText(editable)).toBe("recent prompt");
    await key("ArrowUp");
    expect(extractText(editable)).toBe("历史提问");
    await key("ArrowDown");
    expect(extractText(editable)).toBe("recent prompt");
    await key("ArrowDown");
    expect(extractText(editable)).toBe("");
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("cancelling a Chinese IME composition does not send; Enter after the next composition still sends", async () => {
    await act(async () => {
      editable.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
      editable.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: "" }));
    });
    expect(onSubmit).not.toHaveBeenCalled();
    await act(async () => {
      editable.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
      editable.textContent = "下一次输入";
      editable.dispatchEvent(new CompositionEvent("compositionend", {
        bubbles: true,
        data: "下一次输入",
      }));
    });
    await key("Enter", { keyCode: 13 });
    expect(onSubmit).toHaveBeenCalledExactlyOnceWith("下一次输入");
  });
});

describe("proxy quick toggle", () => {
  it("without configuration keeps the icon and opens proxy settings", () => {
    expect(getProxyQuickToggleAction({ enabled: false, url: null })).toBe("settings");
    expect(getProxyQuickToggleAction({ enabled: false, url: "" })).toBe("settings");
  });

  it("with a valid address toggles the proxy instead of opening settings", () => {
    expect(getProxyQuickToggleAction({ enabled: false, url: "http://127.0.0.1:7890" })).toBe(
      "toggle",
    );
  });

  it("when enabled, allows turning off even with an invalid address", () => {
    expect(getProxyQuickToggleAction({ enabled: true, url: "not-a-url" })).toBe("toggle");
  });
});
describe("proxy quick toggle copy", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    vi.restoreAllMocks();
    localStorage.clear();
    resetUiPrefsCache();
  });
  // Regression: the button's aria-label must resolve to real copy. Proxy
  // labels were once deleted by mistake while the component still referenced
  // them, which pure function tests cannot catch: only rendering this state
  // pins it. The proxy toggle lives in the StatusBar, and only while it is on
  // (#110 left only the essential row).
  it("when on, shows the translated toggle copy rather than the message key", async () => {
    vi.spyOn(ipc, "getAppSettings").mockResolvedValue({
      systemProxyEnabled: true,
      systemProxyUrl: "http://127.0.0.1:7890",
    } as AppSettings);
    await act(async () => {
      root.render(
        <HashRouter>
          <StatusBar />
        </HashRouter>,
      );
    });
    expect(
      container.querySelector(`button[aria-label="${i18n.t("chat.proxyOn")}"]`),
    ).not.toBeNull();
    expect(container.querySelector('button[aria-label="chat.proxyOn"]')).toBeNull();
  });
});

// Regression: a blocked send control must say WHY it is blocked. The tooltip
// only exists when `disabledReason` reaches ComposerToolbar, so a natively
// disabled button (no hover, no focus) would keep the reason unreadable.
describe("send button precondition explanation", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
  });

  it("with a disabled reason stays hoverable (aria-disabled + guard) instead of natively disabled", async () => {
    const onSubmit = vi.fn();
    const reason = "Start a session in the sidebar before sending";
    await act(async () => {
      root.render(
        <HashRouter>
          <Composer value="hello" disabled disabledReason={reason} onSubmit={onSubmit} />
        </HashRouter>,
      );
    });

    // aria-label goes through i18n: the query finds the real copy ("Send"), not the message key.
    const send = container.querySelector<HTMLButtonElement>(
      `button[aria-label="${i18n.t("chat.send")}"]`,
    );
    expect(send).not.toBeNull();
    expect(send!.getAttribute("aria-disabled")).toBe("true");
    expect(send!.disabled).toBe(false);

    await act(async () => {
      send!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("without a reason keeps the original native disabled semantics (no extra tooltip wrapper)", async () => {
    await act(async () => {
      root.render(
        <HashRouter>
          <Composer value="hello" disabled onSubmit={vi.fn()} />
        </HashRouter>,
      );
    });

    // aria-label goes through i18n: the query finds the real copy ("Send"), not the message key.
    const send = container.querySelector<HTMLButtonElement>(
      `button[aria-label="${i18n.t("chat.send")}"]`,
    );
    expect(send).not.toBeNull();
    expect(send!.disabled).toBe(true);
    expect(send!.hasAttribute("aria-disabled")).toBe(false);
  });

  it("with a reason the reason is readable (the tooltip is really attached to the button, not just passed as a prop)", async () => {
    const reason = "Start a session in the sidebar before sending";
    await act(async () => {
      root.render(
        <HashRouter>
          <Composer value="hello" disabled disabledReason={reason} onSubmit={vi.fn()} />
        </HashRouter>,
      );
    });

    const send = container.querySelector<HTMLButtonElement>(
      `button[aria-label="${i18n.t("chat.send")}"]`,
    );
    // Keyboard reachability is the whole point of this branch: focusing should
    // show the reason. (A natively disabled button cannot receive focus, so
    // this assertion necessarily failed under the old implementation.)
    await act(async () => {
      send!.focus();
    });
    expect(document.body.textContent).toContain(reason);
  });
});

/**
 * When sending is blocked by a precondition, the input must no longer advertise
 * "Enter to send": in that state Enter is simply dropped by the onKeyDown
 * guard. This pins that "the placeholder really reaches the DOM"; otherwise
 * losing the placeholder or passing it to the wrong prop would go unnoticed.
 */
describe("input placeholder adapts to the precondition", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    localStorage.clear();
    resetUiPrefsCache();
  });

  it("a given placeholder replaces the default copy", async () => {
    const blocked = "Start a session in the sidebar, then type here";
    await act(async () => {
      root.render(
        <HashRouter>
          <Composer value="hello" disabled disabledReason={blocked} placeholder={blocked} onSubmit={vi.fn()} />
        </HashRouter>,
      );
    });

    const box = container.querySelector('[data-placeholder]');
    expect(box?.getAttribute("data-placeholder")).toBe(blocked);
  });

  it("without a placeholder keeps the default copy", async () => {
    await act(async () => {
      root.render(
        <HashRouter>
          <Composer value="hello" onSubmit={vi.fn()} />
        </HashRouter>,
      );
    });

    const box = container.querySelector('[data-placeholder]');
    expect(box?.getAttribute("data-placeholder")).toBe(i18n.t("chat.inputPlaceholderPlain"));
  });

  it("lists the @ / # hints when the composer-hints preference is on", async () => {
    setUiPref("composerHints", true);
    await act(async () => {
      root.render(
        <HashRouter>
          <Composer value="hello" onSubmit={vi.fn()} />
        </HashRouter>,
      );
    });

    const box = container.querySelector('[data-placeholder]');
    expect(box?.getAttribute("data-placeholder")).toBe(i18n.t("chat.inputPlaceholder"));
  });
});

describe("status row is always the essential one (#110)", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    vi.spyOn(ipc, "getAppSettings").mockResolvedValue({
      systemProxyEnabled: false,
      systemProxyUrl: "http://127.0.0.1:7890",
    } as AppSettings);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.restoreAllMocks();
    localStorage.clear();
    resetUiPrefsCache();
  });

  async function renderBar(usagePct: number) {
    await act(async () => {
      root.render(
        <HashRouter>
          <StatusBar usagePct={usagePct} />
        </HashRouter>,
      );
    });
  }
  // The trigger's name carries the percentage ("Context window 70%").
  const meter = () => container.querySelector(`button[aria-label^="${i18n.t("chat.contextWindow")}"]`);
  // Any proxy control (en copy starts with "Proxy").
  const proxy = () => container.querySelector('button[aria-label^="Proxy"]');

  it("no meter before any context is used, no proxy that is off", async () => {
    await renderBar(0);
    expect(meter()).toBeNull();
    expect(proxy()).toBeNull();
  });

  it("shows the meter once some context is used, on its own control", async () => {
    await renderBar(10);
    expect(meter()?.textContent).toContain("10%");
    await renderBar(70);
    expect(meter()?.textContent).toContain("70%");
    // Only the context: no limits or cost share its control.
    expect(meter()?.querySelector("[data-limits-meter], [data-cost-badge]")).toBeNull();
  });

  it("a stored 'full' or 'hidden' from before #110 no longer changes the row", async () => {
    localStorage.setItem("thock.ui.prefs", JSON.stringify({ statusBar: "full" }));
    resetUiPrefsCache();
    await renderBar(0);
    expect(meter()).toBeNull();
    expect(proxy()).toBeNull();
    await act(async () => root.unmount());
    root = createRoot(container);
    localStorage.setItem("thock.ui.prefs", JSON.stringify({ statusBar: "hidden" }));
    resetUiPrefsCache();
    await renderBar(90);
    expect(meter()?.textContent).toContain("90%");
  });
});

describe("plan limits meter in the status row", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    vi.spyOn(ipc, "getAppSettings").mockResolvedValue({
      systemProxyEnabled: false,
      systemProxyUrl: "http://127.0.0.1:7890",
    } as AppSettings);
    void i18n.changeLanguage("en");
    useUsageLimitsStore.setState({ byEngine: {}, sessionCosts: {}, liveSpendUsd: 0 });
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.restoreAllMocks();
    localStorage.clear();
    resetUiPrefsCache();
    useUsageLimitsStore.setState({ byEngine: {}, sessionCosts: {}, liveSpendUsd: 0 });
  });

  const inAnHour = Math.floor(Date.now() / 1000) + 3600;
  function limits(fiveHour: number, status?: string) {
    // The bar may be mounted: store updates re-render it.
    act(() => applyRateLimitsEvent(
      {
        engine: "claude",
        windows: [
          { id: "five_hour", usedPercent: fiveHour, resetsAt: inAnHour, ...(status ? { status } : {}) },
          { id: "seven_day", usedPercent: 12, resetsAt: inAnHour + 86400 },
        ],
        receivedAt: Date.now(),
      },
      "claude",
    ));
  }
  async function renderBar(engine = "claude") {
    await act(async () => {
      root.render(
        <HashRouter>
          <StatusBar usagePct={10} engine={engine} sessionId="s-1" />
        </HashRouter>,
      );
    });
  }
  const meter = () => container.querySelector<HTMLElement>("[data-limits-meter]");
  const ring = () => meter()?.querySelector<SVGElement>("[data-limit-ring]")?.dataset.limitRing;
  const label = () => meter()?.getAttribute("aria-label");

  it("stays in place without data and says when it comes", async () => {
    await renderBar();
    expect(label()).toBe("Plan limits: Appears after the first message");
    expect(ring()).toBe("normal");
  });

  it("the ring is what is used of the 5 hours, on its own control", async () => {
    limits(40);
    await renderBar();
    expect(label()).toBe("Plan limits: 40% used");
    expect(ring()).toBe("normal");
    limits(82);
    await renderBar();
    expect(label()).toBe("Plan limits: 82% used");
    expect(ring()).toBe("low");
    limits(100);
    await renderBar();
    expect(label()).toBe("Plan limits: 100% used");
    expect(ring()).toBe("out");
    // No figure in the row, and the context (10%) has its own control.
    expect(meter()?.textContent).toBe("");
  });

  it("a warning status of the engine colours it early", async () => {
    limits(30, "allowed_warning");
    await renderBar();
    expect(ring()).toBe("low");
  });

  it("the ring follows the conversation's engine; the panel lists every engine", async () => {
    limits(90);
    await renderBar("codex");
    // Claude's figure is never passed off as Codex's.
    expect(label()).toBe("Plan limits: Appears after the first message");
    expect(ring()).toBe("normal");
    await act(async () => meter()!.click());
    const entries = [...document.querySelectorAll<HTMLElement>("[data-limits-engine]")];
    expect(entries.map((entry) => entry.getAttribute("aria-label"))).toEqual(["Codex CLI, —", "Claude Code, 90%"]);
    await act(async () => entries[1].click());
    const shown = document.querySelector<HTMLElement>("[data-limits-shown]")!;
    expect(shown.dataset.limitsShown).toBe("claude");
    expect(shown.textContent).toContain("90%");
  });
});

describe("conversation cost in the status row (#113)", () => {
  let container: HTMLDivElement;
  let root: Root;
  let budget: number | null = null;

  function usageRow(billing: UsageRow["billing"], usd: number, patch: Partial<UsageRow> = {}): UsageRow {
    return {
      key: "claude/s-1",
      billing,
      turns: 2,
      inputTokens: 1000,
      outputTokens: 200,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      reportedCostUsd: usd,
      estimatedCostUsd: 0,
      unpricedTurns: 0,
      ...patch,
    };
  }

  beforeEach(async () => {
    await i18n.changeLanguage("en");
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    budget = null;
    resetCostBudgetForTests();
    vi.spyOn(ipc, "getAppSettings").mockImplementation(
      async () => ({ systemProxyEnabled: false, monthlyBudgetUsd: budget }) as AppSettings,
    );
    useUsageLimitsStore.setState({ byEngine: {}, sessionCosts: {}, liveSpendUsd: 0 });
    usageMocks.sessionTotal.mockReset().mockResolvedValue([]);
    usageMocks.summary.mockReset().mockResolvedValue([]);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.restoreAllMocks();
    localStorage.clear();
    resetUiPrefsCache();
    resetCostBudgetForTests();
  });

  async function renderBar(sessionId = "s-1") {
    await act(async () => {
      root.render(
        <HashRouter>
          <StatusBar usagePct={10} engine="claude" sessionId={sessionId} />
        </HashRouter>,
      );
    });
  }
  const badge = () => container.querySelector<HTMLElement>("[data-cost-badge]");

  it("shows nothing before the conversation's first turn", async () => {
    await renderBar();
    expect(usageMocks.sessionTotal).toHaveBeenCalledWith("claude", "s-1");
    expect(badge()).toBeNull();
  });

  it("subscription: no cost at all, an equivalent price is not money spent", async () => {
    usageMocks.sessionTotal.mockResolvedValue([usageRow("equivalent", 1.2)]);
    await renderBar();
    expect(badge()).toBeNull();
    act(() => recordTurnCost("claude", "s-1", { input_tokens: 10, cost_usd: 0.3, billing: "equivalent" }));
    expect(badge()).toBeNull();
    expect(container.textContent).not.toContain("equiv.");
  });

  it("spend: the all-time total plus turns that land later, read once", async () => {
    usageMocks.sessionTotal.mockResolvedValue([usageRow("spend", 1.2)]);
    await renderBar();
    expect(badge()?.textContent).toBe("$1.20");
    act(() => recordTurnCost("claude", "s-1", { input_tokens: 10, cost_usd: 0.3, billing: "spend" }));
    expect(badge()?.textContent).toBe("$1.50");
    // The ledger is not read again after each turn.
    expect(usageMocks.sessionTotal).toHaveBeenCalledTimes(1);
  });

  it("a turn the live store saw before the read is not counted twice", async () => {
    act(() => recordTurnCost("claude", "s-1", { input_tokens: 10, cost_usd: 0.3, billing: "spend" }));
    // The ledger already holds that turn.
    usageMocks.sessionTotal.mockResolvedValue([usageRow("spend", 0.3, { turns: 1 })]);
    await renderBar();
    expect(badge()?.textContent).toBe("$0.30");
  });

  it("real spend wins the number and turns amber at 80% of the budget, red with a warning at 100%", async () => {
    budget = 10;
    usageMocks.sessionTotal.mockResolvedValue([usageRow("equivalent", 5), usageRow("spend", 0.4)]);
    usageMocks.summary.mockResolvedValue([usageRow("spend", 8.5, { key: "claude" })]);
    await renderBar();
    await act(async () => {});
    expect(badge()?.dataset.costBadge).toBe("spend");
    expect(badge()?.textContent).toBe("$0.40");
    expect(badge()?.className).toContain("text-text-warning-primary");
    expect(container.querySelector("[data-budget-alert]")).toBeNull();
    // Spend from any conversation counts toward the month.
    act(() => recordTurnCost("claude", "other", { input_tokens: 1, cost_usd: 2, billing: "spend" }));
    expect(badge()?.className).toContain("text-text-error-primary");
    expect(container.querySelector("[data-budget-alert]")?.textContent).toBe("Monthly budget reached");
  });

  it("no budget: spend stays uncoloured and the month is never read", async () => {
    usageMocks.sessionTotal.mockResolvedValue([usageRow("spend", 50)]);
    await renderBar();
    expect(badge()?.className).toContain("text-text-secondary");
    expect(usageMocks.summary).not.toHaveBeenCalled();
  });

  it("a subscription conversation shows no cost even with the month over budget", async () => {
    budget = 1;
    usageMocks.sessionTotal.mockResolvedValue([usageRow("equivalent", 9)]);
    usageMocks.summary.mockResolvedValue([usageRow("spend", 5, { key: "claude" })]);
    await renderBar();
    await act(async () => {});
    expect(badge()).toBeNull();
    // The month is over budget all the same: the warning is about real spend.
    expect(container.querySelector("[data-budget-alert]")).not.toBeNull();
  });

  it("local turns show tokens", async () => {
    usageMocks.sessionTotal.mockResolvedValue([usageRow("local", 0, { inputTokens: 12_000, outputTokens: 0 })]);
    await renderBar();
    expect(badge()?.textContent).toBe("12K tokens");
  });
});
