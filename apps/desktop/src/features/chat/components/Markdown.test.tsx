import { act } from "react";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import ReactMarkdown from "react-markdown";
import { copyText } from "@thock/ipc/clipboard";
import Markdown from "@thock/chat/features/chat/components/Markdown";
import { TimelineVisibleContext } from "@thock/chat/features/chat/components/timeline-visibility";
import { resetMarkdownImageCaches } from "@thock/chat/features/chat/components/markdown-image-source";
import { resetRemoteImageApprovalsForTests } from "@thock/ui/components/base/remote-image";
import { loadKatex } from "@thock/chat/features/chat/components/lazy-katex";
const imageIpc = vi.hoisted(() => ({
  listDir: vi.fn(),
  listFileIndex: vi.fn(),
  readFile: vi.fn(),
}));

vi.mock("@thock/ipc", () => ({ ipc: imageIpc }));
vi.mock("react-markdown", { spy: true });
vi.mock("@thock/ipc/clipboard", () => ({ copyText: vi.fn(async () => true) }));


// React's act() environment flag — a well-known global the runtime can't
// validate, so a named cast with no narrowing is the right boundary.
const actEnvironment = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
actEnvironment.IS_REACT_ACT_ENVIRONMENT = true;

/** Two-line fence so the host `pre` override renders the full CodeBlock card
 *  (single-line fences take the compact path). */
const FENCE = "```ts\nconst a = 1;\nconst b = 2;\n```";

let container: HTMLDivElement;
let root: Root;

// KaTeX is a lazy chunk the app warms right after startup (bootstrap.tsx).
// Load it up front, as the app has by the time replies render, so parse
// counts and reveal assertions are not disturbed by its late arrival.
beforeAll(async () => {
  await loadKatex();
});

beforeEach(() => {
  imageIpc.listDir.mockReset();
  imageIpc.listFileIndex.mockReset();
  imageIpc.readFile.mockReset();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

async function renderMarkdown(text: string) {
  await act(async () => {
    root.render(<Markdown text={text} workspacePath="/ws" />);
  });
}

async function renderStream(text: string, streaming = true) {
  await act(async () => root.render(<Markdown text={text} workspacePath="/ws" streaming={streaming} />));
  await act(async () => vi.advanceTimersByTime(350));
}

describe("Markdown visibility and live reveal", () => {
  it("only listens for document visibility while a visible reply can animate", async () => {
    vi.useFakeTimers();
    const add = vi.spyOn(document, "addEventListener");
    const remove = vi.spyOn(document, "removeEventListener");
    const listeners = () =>
      add.mock.calls.filter(([event]) => event === "visibilitychange").length -
      remove.mock.calls.filter(([event]) => event === "visibilitychange").length;
    const render = (visible: boolean, streaming: boolean, text: string) =>
      act(async () => root.render(
        <TimelineVisibleContext.Provider value={visible}>
          {Array.from({ length: 10 }, (_, i) => <Markdown key={i} text={String(i)} workspacePath="/ws" />)}
          <Markdown text={text} workspacePath="/ws" streaming={streaming} />
        </TimelineVisibleContext.Provider>,
      ));
    const tail = "Start 👩‍💻 receiving new content";
    try {
      await render(true, false, "Start");
      expect(listeners()).toBe(0);
      await render(true, true, "Start");
      // Append after the parse throttle window so the only pending work
      // is the reveal frame and its watchdog.
      await act(async () => vi.advanceTimersByTime(350));
      await render(true, true, tail);
      expect(listeners()).toBe(1);
      expect(vi.getTimerCount()).toBe(2);
      await render(false, true, tail);
      expect(listeners()).toBe(0);
      expect(vi.getTimerCount()).toBe(0);
      expect(container.textContent).toContain(tail);
      const restored = tail + " background delta";
      await render(true, true, restored);
      expect(listeners()).toBe(1);
      expect(container.textContent).toContain(restored);
      expect(vi.getTimerCount()).toBe(0);
      await act(async () => vi.advanceTimersByTime(350));
      const next = restored + " live delta";
      await render(true, true, next);
      expect(container.textContent).toContain(restored);
      expect(container.textContent).not.toContain(next);
      expect(vi.getTimerCount()).toBe(2);
      await render(true, false, next);
      expect(listeners()).toBe(0);
      expect(container.textContent).toContain(next);
      expect(vi.getTimerCount()).toBe(0);
      await render(true, true, next);
      await act(async () => root.render(null));
      expect(listeners()).toBe(0);
    } finally {
      add.mockRestore();
      remove.mockRestore();
      vi.useRealTimers();
    }
  });

  it("finishes on document hide, keeps animating on blur and resumes after visibility returns", async () => {
    vi.useFakeTimers();
    let hidden = false;
    Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden });
    const stream = (text: string) =>
      act(async () => root.render(<Markdown text={text} workspacePath="/ws" streaming />));
    try {
      await renderStream("Initial");
      await stream("Initial 👋");
      act(() => { window.dispatchEvent(new Event("blur")); });
      expect(vi.getTimerCount()).toBe(2);
      hidden = true;
      act(() => { document.dispatchEvent(new Event("visibilitychange")); });
      expect(container.textContent).toBe("Initial 👋");
      expect(vi.getTimerCount()).toBe(0);
      await act(async () => vi.advanceTimersByTime(350));
      await stream("Initial 👋 background");
      expect(container.textContent).toBe("Initial 👋 background");
      expect(vi.getTimerCount()).toBe(0);
      hidden = false;
      act(() => { document.dispatchEvent(new Event("visibilitychange")); });
      await act(async () => vi.advanceTimersByTime(350));
      await stream("Initial 👋 background more");
      expect(vi.getTimerCount()).toBe(2);
      await act(async () => vi.advanceTimersByTime(350));
      expect(container.textContent).toBe("Initial 👋 background more");
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      Reflect.deleteProperty(document, "hidden");
      vi.useRealTimers();
    }
  });
});

describe("Markdown live rendering", () => {
  it("reuses completed Markdown without disturbing selection, code copy or the reveal cursor", async () => {
    vi.useFakeTimers();
    const prefix = "中文 👩‍💻 e\u0301 **bold** ".repeat(35) + "$a^2$" +
      "\n\n|Header|Value|\n|---|---|\n|Sample|one|\n\n" + FENCE;
    try {
      await renderStream(prefix);
      const paragraph = container.querySelector("p")!;
      const table = container.querySelector("table")!;
      const code = container.querySelector("pre")!;
      const range = document.createRange();
      range.selectNodeContents(table.querySelector("td")!);
      window.getSelection()!.addRange(range);
      vi.mocked(ReactMarkdown).mockClear();
      const next = prefix + "\n\nTail 🙂";
      await renderStream(next);
      await renderStream(next + " **done**");
      const parsed = vi.mocked(ReactMarkdown).mock.calls.map(([options]) => options.children);
      expect(parsed).toHaveLength(2);
      expect(parsed.every(text => !text?.includes("Header"))).toBe(true);
      expect(container.querySelector(".prose-chat > p:last-child")?.textContent).toBe("Tail 🙂 done");
      await renderStream(next + " **done**", false);
      expect(container.querySelector("p")).toBe(paragraph);
      expect(container.querySelector("table")).toBe(table);
      expect(container.querySelector("pre")).toBe(code);
      expect(window.getSelection()!.toString()).toBe("Sample");
      await act(async () => container.querySelector<HTMLButtonElement>(".md-codeblock-copy")!.click());
      expect(copyText).toHaveBeenCalledWith("const a = 1;\nconst b = 2;");
    } finally {
      window.getSelection()!.removeAllRanges();
      vi.useRealTimers();
    }
  });

  it("keeps the tail selected when a TypeScript index signature arrives after plain prose", async () => {
    vi.useFakeTimers();
    try {
      const first = "text".repeat(150);
      const second = first + "\n\nSecond part";
      await renderStream(first);
      await renderStream(second);
      const range = document.createRange();
      range.selectNodeContents(container.querySelector("p:last-child")!);
      window.getSelection()!.addRange(range);
      await renderStream(second + "\n\n```ts\ninterface Map { [key: string]: number }");
      expect(window.getSelection()!.toString()).toBe("Second part");
    } finally {
      window.getSelection()!.removeAllRanges();
      vi.useRealTimers();
    }
  });

  it("retains the selection across trailing space and the paragraph across formatting and settlement", async () => {
    vi.useFakeTimers();
    try {
      await renderStream("Hi world");
      const paragraph = container.querySelector("p")!;
      const range = document.createRange();
      const node = paragraph.querySelector("span")!.firstChild!;
      range.setStart(node, 0);
      range.setEnd(node, 2);
      window.getSelection()!.addRange(range);
      await renderStream("Hi world ");
      expect(container.querySelector("p")).toBe(paragraph);
      expect(window.getSelection()!.toString()).toBe("Hi");
      await renderStream("Hi world **bold**");
      expect(container.querySelector("p")).toBe(paragraph);
      expect(container.querySelector("strong")?.textContent).toBe("bold");
      await renderStream("Hi world **bold**", false);
      expect(container.querySelector("p")).toBe(paragraph);
      expect(container.textContent).toBe("Hi world bold");
    } finally {
      window.getSelection()!.removeAllRanges();
      vi.useRealTimers();
    }
  });

  it("publishes parsed live text and preserves the full body when settling", async () => {
    vi.useFakeTimers();
    try {
      const text = "Stable text 🙂 **bold** and `code`";
      await act(async () => root.render(<Markdown text={text} workspacePath="/ws" streaming />));
      await act(async () => vi.advanceTimersByTime(300));
      expect(container.textContent).toBe("Stable text 🙂 bold and code");
      await act(async () => root.render(<Markdown text={`${text} next batch 🙂`} workspacePath="/ws" streaming />));
      expect(container.textContent).toContain("Stable text 🙂 bold and code");
      await act(async () => vi.advanceTimersByTime(300));
      expect(container.textContent).toBe("Stable text 🙂 bold and code next batch 🙂");
      await act(async () => root.render(<Markdown text={`${text} finished`} workspacePath="/ws" />));
      expect(container.textContent).toBe("Stable text 🙂 bold and code finished");
    } finally {
      vi.useRealTimers();
    }
  });

  it("renders host defaults with no registrations (gfm + CodeBlock card)", async () => {
    await renderMarkdown(`~~gone~~\n\n${FENCE}`);
    // remark-gfm still active: strikethrough is a <del>.
    expect(container.querySelector("del")?.textContent).toBe("gone");
    // Host `pre` override still renders the code-block card.
    expect(container.querySelector(".md-codeblock")).not.toBeNull();
  });

});

describe("large document rendering", () => {
  const renderOnTimeline = (text: string, visible: boolean, streaming = false) =>
    act(async () => root.render(
      <TimelineVisibleContext.Provider value={visible}>
        <Markdown text={text} workspacePath="/ws" streaming={streaming} />
      </TimelineVisibleContext.Provider>,
    ));

  it("pauses fence highlights and releases pending selection listeners while hidden", async () => {
    vi.useFakeTimers();
    const body = "const value = 'ok';\n".repeat(1600);
    const source = "```ts\n" + body + "```";
    try {
      await renderOnTimeline(source, true, true);
      const code = container.querySelector("pre code")!;
      const before = code.querySelectorAll(".hljs-keyword").length;
      expect(before).toBeGreaterThan(0);
      expect(before).toBeLessThan(1600);
      await renderOnTimeline(source, false, true);
      for (let i = 0; i < 4; i++) await act(async () => vi.advanceTimersByTime(32));
      expect(code.querySelectorAll(".hljs-keyword")).toHaveLength(before);
      expect(code.textContent).toBe(body);
      expect(vi.getTimerCount()).toBe(0);

      await renderOnTimeline(source, true, true);
      const range = document.createRange();
      range.selectNodeContents(code.children[1]);
      window.getSelection()!.addRange(range);
      const selected = range.toString();
      expect(selected.length).toBeGreaterThan(0);
      await act(async () => vi.advanceTimersByTime(32));
      await renderOnTimeline(source, false, true);
      expect(window.getSelection()!.toString()).toBe(selected);
      await act(async () => {
        window.getSelection()!.removeAllRanges();
        document.dispatchEvent(new Event("selectionchange"));
        // Flush the selectionchange event also queued by removeAllRanges.
        vi.advanceTimersByTime(0);
      });
      expect(code.querySelectorAll(".hljs-keyword")).toHaveLength(before);
      expect(vi.getTimerCount()).toBe(0);
      await renderOnTimeline(source, true, true);
      for (let i = 0; i < 4; i++) await act(async () => vi.advanceTimersByTime(32));
      expect(container.querySelector("pre code")).toBe(code);
      expect(code.querySelectorAll(".hljs-keyword")).toHaveLength(1600);
      expect(code.textContent).toBe(body);
    } finally {
      window.getSelection()!.removeAllRanges();
      vi.useRealTimers();
    }
  });

  it("skips full parses while a standalone long fence grows and rechecks a tentative closing line", async () => {
    vi.useFakeTimers();
    const prefix = "```ts\nconst name = '👩‍💻';\n// " + "x".repeat(18_000);
    try {
      await renderStream(prefix);
      vi.mocked(ReactMarkdown).mockClear();
      const code = container.querySelector("pre code")!;
      await renderStream(prefix + "more\n");
      expect(container.querySelector("pre code")).toBe(code);
      expect(code.textContent).toBe(prefix.slice(6) + "more\n");
      const marker = prefix + "more\n```";
      await renderStream(marker);
      expect(code.querySelector(".hljs-keyword")?.textContent).toBe("const");
      await renderStream(marker + "x");
      expect(code.textContent).toBe(marker.slice(6) + "x\n");
      expect(code.querySelector(".hljs-keyword")).toBeNull();
      expect(vi.mocked(ReactMarkdown)).not.toHaveBeenCalled();
      await renderStream(marker + "x\n```\n**after**", false);
      expect(container.querySelector("strong")?.textContent).toBe("after");
      expect(container.querySelector("pre code")?.textContent).toBe(marker.slice(6) + "x\n");
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps all code available while applying multiline highlights and cancels replaced work", async () => {
    vi.useFakeTimers();
    const body = Array.from({ length: 1600 }, (_, i) =>
      i === 85 ? "/* multi\n\nline */" : `const value${i} = "text👩‍💻";`).join("\n");
    const source = "```ts\n" + body + "\n```";
    try {
      await act(async () => root.render(<Markdown text={source} workspacePath="/ws" streaming />));
      const code = container.querySelector("pre code")!;
      expect(code.textContent).toBe(body + "\n");
      expect(container.querySelector('[aria-busy="true"]')).not.toBeNull();
      const range = document.createRange();
      const pending = code.children[1];
      range.selectNodeContents(pending);
      const selected = range.toString();
      expect(selected.length).toBeGreaterThan(0);
      window.getSelection()!.addRange(range);
      const before = code.querySelectorAll(".hljs-keyword").length;
      await act(async () => vi.advanceTimersByTime(20));
      expect(window.getSelection()!.toString()).toBe(selected);
      expect(code.querySelectorAll(".hljs-keyword").length).toBe(before);
      await act(async () => {
        window.getSelection()!.removeAllRanges();
        document.dispatchEvent(new Event("selectionchange"));
      });
      await act(async () => vi.advanceTimersByTime(20));
      expect(code.querySelectorAll(".hljs-keyword").length).toBeGreaterThan(before);
      await act(async () => container.querySelector<HTMLButtonElement>(".md-codeblock-copy")!.click());
      expect(copyText).toHaveBeenCalledWith(body);
      await renderStream("replaced", false);
      expect(container.textContent).toBe("replaced");
      await act(async () => root.render(<Markdown text={source} workspacePath="/ws" streaming />));
      for (let frame = 0; frame < 20 && container.querySelector('[aria-busy="true"]'); frame++) {
        await act(async () => vi.advanceTimersByTime(20));
        expect(container.querySelector("pre code")?.textContent).toBe(body + "\n");
      }
      expect(container.querySelector('[aria-busy="true"]')).toBeNull();
      expect(container.querySelectorAll(".hljs-keyword")).toHaveLength(1599);
      expect(container.querySelector(".hljs-comment")?.textContent).toBe("/* multi\n\nline */");
      const token = container.querySelector(".hljs-string");
      await renderStream(source + "\n\nend", false);
      expect(container.querySelector(".hljs-string")).toBe(token);
    } finally {
      window.getSelection()!.removeAllRanges();
      vi.useRealTimers();
    }
  });

  it("preserves a large fence's tokens, escaped text, selection and copy value across appends", async () => {
    vi.useFakeTimers();
    const value = 'const label = "</code><img src=x>中文 👩‍💻 e\u0301";\n' +
      "// " + "x".repeat(18_000) + "\nconsole.log(label);";
    const source = "```ts\n" + value + "\n```";
    try {
      await renderStream(source);
      const code = container.querySelector("pre code")!;
      const token = code.querySelector(".hljs-string")!;
      const expected = code.innerHTML;
      expect(code.textContent).toBe(value + "\n");
      expect(code.querySelector("img")).toBeNull();
      const selection = document.createRange();
      selection.selectNodeContents(token);
      window.getSelection()!.addRange(selection);
      await renderStream(source + "\n**after**");
      expect(container.querySelector("strong")?.textContent).toBe("after");
      expect(container.querySelector(".md-codeblock")?.nextSibling?.textContent).toBe("\n");
      expect(container.querySelector(".hljs-string")).toBe(token);
      expect(window.getSelection()!.toString()).toBe(token.textContent);
      await renderStream(source + "\n\nafter");
      await renderStream(source + "\n\nafter done", false);
      expect(container.querySelector(".hljs-string")).toBe(token);
      expect(window.getSelection()!.toString()).toBe(token.textContent);
      expect(container.querySelectorAll(".md-codeblock-copy")).toHaveLength(1);
      await act(async () => container.querySelector<HTMLButtonElement>(".md-codeblock-copy")!.click());
      expect(copyText).toHaveBeenCalledWith(value);
      expect(container.querySelector("pre code")?.innerHTML).toBe(expected);
    } finally {
      window.getSelection()!.removeAllRanges();
      vi.useRealTimers();
    }
  });

  it.each(["", "unknown-thock"])("keeps the selected plain code node on cache hits for '%s'", async language => {
    vi.useFakeTimers();
    const source = "```" + language + "\nab\n" + "x".repeat(18_000) + "\n```";
    try {
      await renderStream(source);
      const text = container.querySelector("pre code")!.firstChild!;
      const range = document.createRange();
      range.setStart(text, 0);
      range.setEnd(text, 2);
      window.getSelection()!.addRange(range);
      await renderStream(source + "\n\nafter");
      expect(container.querySelector("pre code")!.firstChild).toBe(text);
      expect(window.getSelection()!.toString()).toBe("ab");
    } finally {
      window.getSelection()!.removeAllRanges();
      vi.useRealTimers();
    }
  });

  it.each([true, false])("keeps growing code plain until closure or settlement (closed=%s)", async close => {
    vi.useFakeTimers();
    const code = "const name = 1;\n// " + "x".repeat(18_000);
    const open = "```ts\n" + code;
    try {
      await renderStream(open);
      await renderStream(open + "new🙂");
      expect(container.querySelector("pre code")?.textContent).toBe(code + "new🙂\n");
      expect(container.querySelector(".hljs-keyword")).toBeNull();
      await renderStream(open + "new🙂" + (close ? "\n```" : ""), close);
      expect(container.querySelector(".hljs-keyword")?.textContent).toBe("const");
      expect(container.querySelector("pre code")?.textContent).toBe(code + "new🙂\n");
    } finally {
      vi.useRealTimers();
    }
  });

  const largeText = Array.from(
    { length: 320 },
    (_, i) => `## S${i}\n\nBody ${"x".repeat(40)} **bold${i}**`,
  ).join("\n\n");

  it("pauses historical parsing before and between batches and retains completed chunks", async () => {
    vi.useFakeTimers();
    try {
      vi.mocked(ReactMarkdown).mockClear();
      await renderOnTimeline(largeText, true);
      await renderOnTimeline(largeText, false);
      for (let i = 0; i < 4; i++) await act(async () => vi.advanceTimersByTime(32));
      expect(vi.mocked(ReactMarkdown)).not.toHaveBeenCalled();
      expect(container.textContent).toBe(largeText);
      expect(vi.getTimerCount()).toBe(0);

      await renderOnTimeline(largeText, true);
      await act(async () => vi.advanceTimersByTime(16));
      const before = container.querySelectorAll("strong").length;
      expect(before).toBeGreaterThan(0);
      expect(before).toBeLessThan(320);
      await renderOnTimeline(largeText, false);
      await act(async () => vi.advanceTimersByTime(128));
      expect(container.querySelectorAll("strong")).toHaveLength(before);
      expect(vi.getTimerCount()).toBe(0);

      await renderOnTimeline(largeText, true);
      for (let i = 0; i < 4; i++) await act(async () => vi.advanceTimersByTime(32));
      const last = container.querySelectorAll("strong")[319];
      expect(last.textContent).toBe("bold319");
      vi.mocked(ReactMarkdown).mockClear();
      await renderOnTimeline(largeText, false);
      await renderOnTimeline(largeText, true);
      await act(async () => vi.advanceTimersByTime(32));
      expect(container.querySelectorAll("strong")[319]).toBe(last);
      expect(vi.mocked(ReactMarkdown)).not.toHaveBeenCalled();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  async function settleLargeRender() {
    // The plain snapshot paints first, then a transition mounts the chunks.
    for (let i = 0; i < 5; i += 1) {
      await act(async () => {
        const { promise, resolve } = Promise.withResolvers<void>();
        setTimeout(resolve, 30);
        await promise;
      });
    }
  }

  it("mounts a settled historical large reply (>16k chars) progressively after a plain-text first paint", async () => {
    expect(largeText.length).toBeGreaterThan(16_000);
    expect(largeText.length).toBeLessThan(24_000);
    await renderMarkdown(largeText);
    // First paint stays plain text so opening a historical session never blocks input.
    expect(container.querySelectorAll(".md-chunk")).toHaveLength(0);
    expect(container.querySelectorAll("strong")).toHaveLength(0);

    await settleLargeRender();
    expect(container.querySelectorAll(".md-chunk").length).toBeGreaterThan(1);
    expect(container.querySelectorAll("strong").length).toBe(320);
    expect(container.textContent).toContain("bold319");
    expect(container.textContent).not.toContain("**bold319**");
  });

  it("keeps a large live reply formatted as memoized Markdown chunks during streaming and on settle", async () => {
    await act(async () => {
      root.render(<Markdown text={largeText} workspacePath="/ws" streaming />);
    });
    expect(container.querySelectorAll(".md-chunk").length).toBeGreaterThan(1);
    expect(container.querySelectorAll("strong").length).toBe(320);
    expect(container.textContent).toContain("bold319");
    expect(container.textContent).not.toContain("**bold319**");

    // Settling a live stream must keep all formatted chunks mounted immediately
    // without flashing back to plain text on the settle commit.
    await act(async () => {
      root.render(<Markdown text={largeText} workspacePath="/ws" />);
    });
    expect(container.querySelectorAll(".md-chunk").length).toBeGreaterThan(1);
    expect(container.querySelectorAll("strong").length).toBe(320);
    expect(container.textContent).not.toContain("**bold319**");
  });
});

describe("math rendering", () => {
  it("typesets inline math instead of leaving the source literal", async () => {
    await renderMarkdown("Energy conservation $E = mc^2$ the end");
    expect(container.querySelector(".katex")).not.toBeNull();
    // The raw TeX must not survive as visible text next to the typeset math.
    expect(container.textContent).not.toContain("$E = mc^2$");
  });

  it("typesets display math as a centered block", async () => {
    await renderMarkdown("Derivation:\n\n$$\n\\int_0^1 x^2 \\, dx = \\frac{1}{3}\n$$\n\nDone");
    expect(container.querySelector(".katex-display")).not.toBeNull();
    // The raw markup is gone: what remains is typeset, not source. (KaTeX
    // keeps the TeX inside its MathML annotation for assistive tech, which
    // is why the check looks for the delimiters and not for "\frac".)
    expect(container.textContent).not.toContain("$$");
  });

  it("promotes a formula that owns its line to a display block", async () => {
    // Models write this single-line form constantly; the parser alone would
    // render it inline and wedge the formula into the paragraph flow.
    await renderMarkdown("Derivation:\n\n$$\\int_0^1 x^2 \\, dx = \\frac{1}{3}$$\n\nDone");
    expect(container.querySelector(".katex-display")).not.toBeNull();
  });

  it("typesets LaTeX `\\[ ... \\]` display math", async () => {
    // gpt/codex write display math with LaTeX delimiters; remark-math does
    // not know them, so before the fix the whole formula leaked as raw TeX.
    await renderMarkdown(
      "This formula is the total instantaneous volatility:\n\n\\[\n\\sigma_{\\mathrm{tot}}(t,S_t,X_t)\n\\]\n\nwhere each term…",
    );
    expect(container.querySelector(".katex-display")).not.toBeNull();
    expect(container.textContent).not.toContain("\\[");
    expect(container.textContent).not.toContain("\\]");
  });

  it("typesets LaTeX `\\( ... \\)` inline math", async () => {
    await renderMarkdown("Converges when \\(x > 0\\) holds");
    expect(container.querySelector(".katex")).not.toBeNull();
    expect(container.textContent).not.toContain("\\(");
  });

  it("keeps math inline when it sits inside a sentence", async () => {
    await renderMarkdown("From $a^2 + b^2 = c^2$ we conclude");
    expect(container.querySelector(".katex")).not.toBeNull();
    expect(container.querySelector(".katex-display")).toBeNull();
  });

  it("renders a box command with nested math-mode dollars as one formula", async () => {
    await renderMarkdown(
      "Color test: $\\nabla_\\theta \\mathcal{L} and \\colorbox{yellow}{$\\displaystyle \\int_{-\\infty}^{\\infty} e^{-x^2} dx = \\sqrt{\\pi}$}$",
    );
    // One formula — the inner `$...$` must not split it into an error span
    // plus a raw-TeX text leak.
    expect(container.querySelectorAll(".katex").length).toBe(1);
    expect(container.querySelector(".katex-error")).toBeNull();
    const outside = [...container.querySelectorAll("*")]
      .filter((el) => !el.closest(".katex") && el.children.length === 0)
      .map((el) => el.textContent ?? "")
      .join("");
    expect(outside).not.toContain("\\int");
    expect(outside).not.toContain("\\colorbox");
  });

  it("renders nested box math in a display formula", async () => {
    await renderMarkdown(
      "$$\n\\hat{p} = \\mathrm{softmax}(Wh + b) \\quad \\colorbox{yellow}{$x^2$}\n$$",
    );
    expect(container.querySelector(".katex-display")).not.toBeNull();
    expect(container.querySelector(".katex-error")).toBeNull();
  });

  it("leaves dollar signs inside code blocks alone", async () => {
    await renderMarkdown("```sh\necho $HOME\n```");
    expect(container.querySelector(".katex")).toBeNull();
    expect(container.textContent).toContain("$HOME");
  });

  it("preserves KaTeX's inline positioning styles through the span override", async () => {
    // KaTeX lifts superscripts and stacks fractions with inline styles
    // (`style="top:-3.06em"`, strut heights). The host span override once
    // dropped every prop except className, collapsing the whole formula
    // onto the baseline with overlapping glyphs.
    await renderMarkdown("Square $a^2 + \\frac{1}{\\ln x}$ done");
    const styled = container.querySelectorAll<HTMLElement>(".katex span[style]");
    expect(styled.length).toBeGreaterThan(0);
    const tops = [...styled].map((el) => el.style.top).filter(Boolean);
    expect(tops.length).toBeGreaterThan(0);
  });

  it("keeps the formula whole while the row is streaming", async () => {
    // Reveal spans render text as a moving prefix; a formula must never be
    // truncated by that (the reveal-plan unit test guards the mechanism).
    await act(async () => {
      root.render(<Markdown text={"$a+b$ and also $c$"} workspacePath="/ws" streaming />);
    });
    const katex = container.querySelector(".katex");
    expect(katex).not.toBeNull();
    expect(katex?.textContent ?? "").toContain("a");
    expect(katex?.textContent ?? "").toContain("+");
  });
});

describe("GFM email autolinks (WKWebView lookbehind compatibility)", () => {
  it("autolinks an email at a word boundary", async () => {
    await renderMarkdown("Contact a@b.co thanks");
    const link = container.querySelector("a[href='mailto:a@b.co']");
    expect(link?.textContent).toBe("a@b.co");
  });

  it("still refuses an email glued to a preceding non-boundary character", async () => {
    // Boundary behavior the lookbehind used to contribute: an email glued to a
    // preceding "/" must not become a link. The tokenizer rejects it first
    // here, and `findEmail`'s own `previous(match, true)` check keeps rejecting
    // it on any transform-only path.
    await renderMarkdown("Send to/a@b.co");
    expect(container.querySelector("a[href^='mailto:']")).toBeNull();
  });

  it("resolves a lookbehind-free email regex for Safari/WKWebView < 16.4", () => {
    // Regression: remark-gfm's email autolink regex used to carry the
    // lookbehind `(?<=^|\s|\p{P}|\p{S})`. JavaScriptCore before Safari 16.4
    // cannot parse lookbehind and throws
    // `SyntaxError: invalid group specifier name` on every Markdown parse,
    // which crashed the whole app on launch (chat restore / release notes).
    // The pnpm patch in patches/ removes it; keep this guard so a future
    // dependency bump cannot silently bring the crash back.
    const requireFromTest = createRequire(import.meta.url);
    const requireFromRemarkGfm = createRequire(requireFromTest.resolve("remark-gfm"));
    const requireFromGfm = createRequire(requireFromRemarkGfm.resolve("mdast-util-gfm"));
    const autolinkEntry = requireFromGfm.resolve("mdast-util-gfm-autolink-literal");
    const source = readFileSync(autolinkEntry, "utf8");
    expect(source).not.toMatch(/\(\?<[=!]/);
  });
});

describe("Markdown images", () => {
  const imagePath = "1live2d/references/claude-gpt-20261019/claude-candidates.jpg";
  const candidateUrl = "data:image/jpeg;base64,Y2FuZGlkYXRl";

  function imageFile(dataUrl: string) {
    return { kind: "image", text: null, dataUrl, truncated: false };
  }

  function dirEntry(name: string, mtimeMs = 1) {
    return { name, isDir: false, size: 12, mtimeMs };
  }

  async function renderIn(text: string, workspacePath: string) {
    await act(async () => {
      root.render(<Markdown text={text} workspacePath={workspacePath} />);
    });
  }

  async function remount(text: string) {
    await act(async () => root.unmount());
    root = createRoot(container);
    await renderMarkdown(text);
  }

  /** Every file IPC the image path triggered, in call order per command. */
  function fileCalls() {
    return [
      ...imageIpc.listDir.mock.calls.map(([path]) => `listDir ${path}`),
      ...imageIpc.listFileIndex.mock.calls.map(([path]) => `listFileIndex ${path}`),
      ...imageIpc.readFile.mock.calls.map(([path]) => `readFile ${path}`),
    ];
  }

  beforeEach(() => {
    resetMarkdownImageCaches();
    resetRemoteImageApprovalsForTests();
  });

  it("loads a workspace-relative image file through the file reader", async () => {
    imageIpc.listDir.mockResolvedValue([dirEntry("claude-candidates.jpg")]);
    imageIpc.readFile.mockResolvedValueOnce(imageFile(candidateUrl));

    await renderMarkdown(`![Claude candidate](${imagePath})`);

    await act(async () => {
      await vi.waitFor(() =>
        expect(imageIpc.readFile).toHaveBeenCalledWith(`/ws/${imagePath}`),
      );
    });

    const image = container.querySelector<HTMLImageElement>("img");
    expect(image?.getAttribute("src")).toBe(candidateUrl);
    expect(image?.alt).toBe("Claude candidate");
    expect(imageIpc.readFile).toHaveBeenCalledWith(`/ws/${imagePath}`);
  });

  it("gates a remote image behind a load button and loads it on click", async () => {
    const url = "https://tracker.example.com/candidate.png";
    await renderMarkdown(`![Remote candidate](${url})`);

    // Nothing is fetched until the user asks: no <img>, a button naming the host.
    expect(container.querySelector("img")).toBeNull();
    const button = container.querySelector<HTMLButtonElement>("button[data-remote-image]");
    expect(button?.textContent).toContain("Load image from tracker.example.com");
    expect(imageIpc.readFile).not.toHaveBeenCalled();

    await act(async () => button!.click());
    const image = container.querySelector<HTMLImageElement>("img");
    expect(image?.getAttribute("src")).toBe(url);
    expect(image?.getAttribute("referrerpolicy")).toBe("no-referrer");
    expect(image?.alt).toBe("Remote candidate");
    expect(imageIpc.readFile).not.toHaveBeenCalled();
  });

  it("remembers a loaded remote image across a remount", async () => {
    const url = "https://example.org/kept.png";
    await renderMarkdown(`![Kept](${url})`);
    await act(async () =>
      container.querySelector<HTMLButtonElement>("button[data-remote-image]")!.click(),
    );
    await remount(`![Kept](${url})`);
    expect(container.querySelector("img")?.getAttribute("src")).toBe(url);
  });

  it("gates plain http images too", async () => {
    await renderMarkdown("![pixel](http://example.net/p.gif)");
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("button[data-remote-image]")?.textContent).toContain(
      "example.net",
    );
  });

  it("renders a raster data URL directly", async () => {
    const url = "data:image/png;base64,cG5n";
    await renderMarkdown(`![Generated image](${url})`);

    expect(container.querySelector("img")?.getAttribute("src")).toBe(url);
    expect(imageIpc.readFile).not.toHaveBeenCalled();
  });

  it.each(["D:/private/secret.png", "/Users/me/secret.png"])(
    "does not touch the file system for %s outside the workspace and shows its alt text",
    async (src) => {
      await renderMarkdown(`![Private image](${src})`);
      await act(async () => {});

      expect(container.querySelector("img")).toBeNull();
      expect(container.textContent).toContain("Private image");
      expect(fileCalls()).toEqual([]);
    },
  );

  // `isPathUnder` compares strings, and the backend answers a `..` path that
  // resolves outside every root with the error that opens the grant dialog.
  it.each([
    "./../outside/secret.png",
    "assets/../../outside/secret.png",
    "/ws/../outside/secret.png",
    "assets/%2E%2E/%2E%2E/outside/secret.png",
    // Markdown needs `\\` for one literal backslash (`\.` is an escape).
    "assets\\\\..\\\\..\\\\outside\\\\secret.png",
  ])("never sends the dot-dot path %s to any file IPC", async (src) => {
    await renderMarkdown(`![Escaped image](${src})`);
    await act(async () => {});

    expect(container.querySelector("img")).toBeNull();
    expect(container.textContent).toBe("Escaped image");
    expect(fileCalls()).toEqual([]);
  });

  // A nested root matters: the parent of `/ws` is "" and would short-circuit.
  it.each([
    ["the workspace root itself", "/home/u/ws"],
    ["the root with a line suffix", "/home/u/ws:3"],
    ["another case on a case-sensitive file system", "/home/u/WS/x.png"],
    ["a Kelvin sign that lower-cases to k", "/home/u/\u212Aws/x.png"],
  ])("never sends %s to any file IPC", async (_label, src) => {
    const workspace = src.includes("\u212A") ? "/home/u/kws" : "/home/u/ws";
    await renderIn(`![Escaped image](${src})`, workspace);
    await act(async () => {});

    expect(container.querySelector("img")).toBeNull();
    expect(fileCalls()).toEqual([]);
  });

  it("matches a Windows workspace regardless of ASCII case", async () => {
    imageIpc.listDir.mockResolvedValue([dirEntry("a.png")]);
    imageIpc.readFile.mockResolvedValue(imageFile("data:image/png;base64,d2lu"));

    await renderIn("![win](c:/Users/Me/ws/img/a.png)", "C:\\Users\\me\\WS");
    await act(async () => {});

    expect(imageIpc.readFile).toHaveBeenCalledWith("c:/Users/Me/ws/img/a.png");
  });

  it("keeps Windows drive-letter link targets clickable", async () => {
    await renderIn("[a.ts](C:/ws/src/a.ts)", "C:\\ws");

    const link = container.querySelector("a.md-file-link");
    expect(link?.getAttribute("href")).toBe("C:/ws/src/a.ts");
  });

  it("reads a Windows drive-letter image inside the workspace", async () => {
    imageIpc.listDir.mockResolvedValue([dirEntry("a.png")]);
    imageIpc.readFile.mockResolvedValue(imageFile("data:image/png;base64,d2lu"));

    await renderIn("![win](C:/ws/img/a.png)", "C:\\ws");
    await act(async () => {});

    expect(imageIpc.readFile).toHaveBeenCalledWith("C:/ws/img/a.png");
    expect(container.querySelector("img")?.getAttribute("src")).toBe("data:image/png;base64,d2lu");
  });

  it("turns a bare relative link target into a file link", async () => {
    await renderMarkdown("[main](src/main.ts)");

    expect(container.querySelector("a.md-file-link")?.getAttribute("href")).toBe("src/main.ts");
  });

  it("still blanks scheme-bearing link and image targets", async () => {
    await renderMarkdown("[a](javascript:alert(1)) [b](file:///etc/passwd) ![c](file:///etc/c.png)");
    await act(async () => {});

    expect(container.querySelector("a")).toBeNull();
    expect(container.querySelector("img")).toBeNull();
    expect(fileCalls()).toEqual([]);
  });

  it("paints the cached image on remount and skips the read while the file is unchanged", async () => {
    imageIpc.listDir.mockResolvedValue([dirEntry("claude-candidates.jpg")]);
    imageIpc.readFile.mockResolvedValue(imageFile(candidateUrl));
    await renderMarkdown(`![Claude candidate](${imagePath})`);
    await act(async () => {});
    expect(imageIpc.readFile).toHaveBeenCalledTimes(1);

    // The parent listing stays pending: whatever shows now came from the cache.
    let releaseListing: (entries: unknown[]) => void = () => {};
    imageIpc.listDir.mockImplementation(
      () => new Promise((resolve) => { releaseListing = resolve; }),
    );
    await remount(`![Claude candidate](${imagePath})`);
    expect(container.querySelector("img")?.getAttribute("src")).toBe(candidateUrl);

    await act(async () => {
      releaseListing([dirEntry("claude-candidates.jpg")]);
    });
    expect(imageIpc.listDir).toHaveBeenCalledTimes(2);
    expect(imageIpc.readFile).toHaveBeenCalledTimes(1);
    expect(container.querySelector("img")?.getAttribute("src")).toBe(candidateUrl);
  });

  it("keeps a read that finished after its row unmounted", async () => {
    imageIpc.listDir.mockResolvedValue([dirEntry("claude-candidates.jpg")]);
    let releaseRead: (file: unknown) => void = () => {};
    imageIpc.readFile.mockImplementationOnce(
      () => new Promise((resolve) => { releaseRead = resolve; }),
    );
    await renderMarkdown(`![Claude candidate](${imagePath})`);
    await act(async () => root.unmount());
    await act(async () => releaseRead(imageFile(candidateUrl)));

    root = createRoot(container);
    await renderMarkdown(`![Claude candidate](${imagePath})`);
    expect(container.querySelector("img")?.getAttribute("src")).toBe(candidateUrl);
    await act(async () => {});
    expect(imageIpc.readFile).toHaveBeenCalledTimes(1);
  });

  it("shares one listing and one read between copies of the same image", async () => {
    imageIpc.listDir.mockResolvedValue([dirEntry("claude-candidates.jpg")]);
    imageIpc.readFile.mockResolvedValue(imageFile(candidateUrl));

    await renderMarkdown(`![a](${imagePath})\n\n![b](${imagePath})`);
    await act(async () => {});

    expect(container.querySelectorAll("img")).toHaveLength(2);
    expect(imageIpc.listDir).toHaveBeenCalledTimes(1);
    expect(imageIpc.readFile).toHaveBeenCalledTimes(1);
  });

  it("reads again on every mount when the parent listing fails", async () => {
    imageIpc.listDir.mockRejectedValue("cannot list");
    imageIpc.listFileIndex.mockResolvedValue([]);
    imageIpc.readFile.mockResolvedValue(imageFile(candidateUrl));
    await renderMarkdown(`![Claude candidate](${imagePath})`);
    await act(async () => {});
    await remount(`![Claude candidate](${imagePath})`);
    await act(async () => {});

    expect(imageIpc.readFile).toHaveBeenCalledTimes(2);
    expect(container.querySelector("img")?.getAttribute("src")).toBe(candidateUrl);
  });

  it("skips the index scan for a recent miss but still finds a file that appears", async () => {
    const now = vi.spyOn(Date, "now").mockReturnValue(1_000_000);
    try {
      imageIpc.listDir.mockResolvedValue([]);
      imageIpc.listFileIndex.mockResolvedValue([]);
      imageIpc.readFile.mockRejectedValue("not found");
      await renderMarkdown(`![Claude candidate](${imagePath})`);
      await act(async () => {});
      expect(imageIpc.listFileIndex).toHaveBeenCalledTimes(1);

      await remount(`![Claude candidate](${imagePath})`);
      await act(async () => {});
      expect(imageIpc.listFileIndex).toHaveBeenCalledTimes(1);
      expect(container.textContent).toBe("Claude candidate");

      now.mockReturnValue(1_000_000 + 16_000);
      await remount(`![Claude candidate](${imagePath})`);
      await act(async () => {});
      expect(imageIpc.listFileIndex).toHaveBeenCalledTimes(2);

      imageIpc.listDir.mockResolvedValue([dirEntry("claude-candidates.jpg")]);
      imageIpc.readFile.mockResolvedValue(imageFile(candidateUrl));
      await remount(`![Claude candidate](${imagePath})`);
      await act(async () => {});
      expect(container.querySelector("img")?.getAttribute("src")).toBe(candidateUrl);
    } finally {
      now.mockRestore();
    }
  });

  it("reads again when the agent regenerated the image under the same name", async () => {
    imageIpc.listDir.mockResolvedValue([dirEntry("claude-candidates.jpg", 1)]);
    imageIpc.readFile.mockResolvedValueOnce(imageFile(candidateUrl));
    await renderMarkdown(`![Claude candidate](${imagePath})`);
    await act(async () => {});

    const regenerated = "data:image/jpeg;base64,bmV3";
    imageIpc.listDir.mockResolvedValue([dirEntry("claude-candidates.jpg", 2)]);
    imageIpc.readFile.mockResolvedValueOnce(imageFile(regenerated));
    await remount(`![Claude candidate](${imagePath})`);
    await act(async () => {});

    expect(imageIpc.readFile).toHaveBeenCalledTimes(2);
    expect(container.querySelector("img")?.getAttribute("src")).toBe(regenerated);
  });

  it("falls back to the alt text when the file is not an image or cannot be read", async () => {
    imageIpc.listDir.mockResolvedValue([dirEntry("main.ts"), dirEntry("big.png")]);
    imageIpc.readFile.mockImplementation(async (path: string) => {
      if (path.endsWith("main.ts")) return { kind: "text", text: "x", dataUrl: null, truncated: false };
      throw "image exceeds 5MB preview limit";
    });

    await renderMarkdown("![code](src/main.ts) ![big](img/big.png)");
    await act(async () => {});

    expect(container.querySelector("img")).toBeNull();
    expect(container.textContent).toBe("code big");
  });
});
