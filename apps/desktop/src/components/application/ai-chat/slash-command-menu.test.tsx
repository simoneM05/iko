import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SlashCommandMenu, type SlashCommandMenuHandle } from "@thock/chat/components/application/ai-chat/slash-command-menu";
import { useSlashCommandStore } from "./slash-commands";
import { type SlashCommandEntry } from "@thock/ipc";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
  // lib/i18n (pulled in via app-commands) initializes i18next with this plugin.
  initReactI18next: { type: "3rdParty", init: () => {} },
}));
// jsdom omits scrollIntoView; the menu calls it to keep the active row visible.
Element.prototype.scrollIntoView ??= () => {};

const ENTRIES: SlashCommandEntry[] = [
  { name: "commit", description: "Commit changes", source: "workspace", kind: "command" },
  { name: "ccg:review", description: "Multi-model code review", source: "global", kind: "command" },
  { name: "code-review", description: "Review code", source: "workspace", kind: "skill" },
];

const optionTexts = (node: HTMLElement) =>
  [...node.querySelectorAll('[role="option"]')].map((el) => el.textContent);

const names = (node: HTMLElement) => optionTexts(node).map((text) => /^\/[\w:-]+?(?=chat\.|[A-Z]|$)/.exec(text ?? "")?.[0]);
/** The rows under a group's header, up to the next one. */
function group(node: HTMLElement, header: string): string[] {
  const found: string[] = [];
  let inside = false;
  for (const box of node.querySelectorAll('[role="listbox"] > div > div')) {
    const own = [...box.children].find((el) => el.getAttribute("role") !== "option")?.textContent;
    if (own) inside = own === header;
    if (inside) found.push(box.querySelector('[role="option"]')!.textContent!);
  }
  return found;
}

describe("SlashCommandMenu", () => {
  let node: HTMLDivElement, root: Root;
  beforeEach(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    node = document.createElement("div");
    document.body.append(node);
    root = createRoot(node);
    useSlashCommandStore.setState({
      byRoot: { "/ws": { entries: ENTRIES, status: "ready", fetchedAt: Date.now() } },
    });
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    node.remove();
  });

  it("groups commands and skills under kind headers", async () => {
    await act(async () =>
      root.render(
        <SlashCommandMenu root="/ws" query="" onSelect={vi.fn()} onClose={vi.fn()} />,
      ),
    );
    const headers = [...node.querySelectorAll('[role="listbox"] > div > div > div:first-child')]
      .map((el) => el.textContent)
      .filter((text) => text?.startsWith("chat.slashGroup"));
    expect(headers).toEqual(["chat.slashGroupApp", "chat.slashGroupCommands", "chat.slashGroupSkills"]);
    // Built-in app rows lead, then commands (backend catalog order), then skills.
    expect(names(node)).toEqual(["/new", "/clear", "/compact", "/mcp", "/btw", "/commit", "/ccg:review", "/code-review"]);
  });

  it("offers /compact only where the agent can do it", async () => {
    const { useChatStore } = await import("@thock/chat/features/chat/store");
    useChatStore.setState({ engines: [{ id: "agy", available: true, enabled: true, supportsImages: false, permissions: [], supportsCompact: false }] });
    try {
      const show = (engine: string) => act(async () => root.render(<SlashCommandMenu root="/ws" engine={engine} query="compact" onSelect={vi.fn()} onClose={vi.fn()} />));
      await show("agy");
      expect(names(node)).toEqual([]);
      await show("codex");
      expect(names(node)).toEqual(["/compact"]);
    } finally {
      useChatStore.setState({ engines: [] });
    }
  });

  it("offers /btw with every agent", async () => {
    const show = (engine: string) => act(async () => root.render(<SlashCommandMenu root="/ws" engine={engine} query="btw" onSelect={vi.fn()} onClose={vi.fn()} />));
    await show("claude");
    expect(names(node)).toEqual(["/btw"]);
    await show("codex");
    expect(names(node)).toEqual(["/btw"]);
  });

  it("groups engine-advertised CLI commands after the disk catalog and hides app-owned names", async () => {
    useSlashCommandStore.setState({
      byRoot: {
        "/ws": {
          // Backend order: disk commands/skills first, CLI rows last.
          entries: [
            ...ENTRIES,
            { name: "loop", source: "cli", kind: "cli" },
            // /compact is app-intercepted: only the app row may appear.
            { name: "compact", source: "cli", kind: "cli" },
          ],
          status: "ready",
          fetchedAt: Date.now(),
        },
      },
    });
    await act(async () =>
      root.render(
        <SlashCommandMenu
          root="/ws"
          engine="claude"
          query=""

          onSelect={vi.fn()}
          onClose={vi.fn()}
        />,
      ),
    );
    const headers = [...node.querySelectorAll('[role="listbox"] > div > div > div:first-child')]
      .map((el) => el.textContent)
      .filter((text) => text?.startsWith("chat.slashGroup"));
    expect(headers).toEqual([
      "chat.slashGroupApp",
      "chat.slashGroupCommands",
      "chat.slashGroupSkills",
      "chat.slashGroupCli",
    ]);
    const rows = optionTexts(node);
    expect(group(node, "chat.slashGroupCli")).toEqual([expect.stringContaining("/loop")]);
    expect(rows.filter((text) => text?.includes("/compact"))).toHaveLength(1);
    expect(group(node, "chat.slashGroupApp").some((text) => text.includes("/compact"))).toBe(true);
  });

  it("hides engine-advertised CLI rows in other engines' sessions", async () => {
    useSlashCommandStore.setState({
      byRoot: {
        "/ws": {
          entries: [
            ...ENTRIES,
            { name: "loop", source: "cli", kind: "cli" },
          ],
          status: "ready",
          fetchedAt: Date.now(),
        },
      },
    });
    await act(async () =>
      root.render(
        <SlashCommandMenu
          root="/ws"
          engine="codex"
          query=""

          onSelect={vi.fn()}
          onClose={vi.fn()}
        />,
      ),
    );
    const headers = [...node.querySelectorAll('[role="listbox"] > div > div > div:first-child')]
      .map((el) => el.textContent)
      .filter((text) => text?.startsWith("chat.slashGroup"));
    expect(headers).toEqual([
      "chat.slashGroupApp",
      "chat.slashGroupCommands",
      "chat.slashGroupSkills",
    ]);
    const rows = optionTexts(node);
    expect(rows.some((text) => text?.includes("/loop"))).toBe(false);
  });

  it("a catalog command named like an app command shadows the app row", async () => {
    useSlashCommandStore.setState({
      byRoot: {
        "/ws": {
          entries: [...ENTRIES, { name: "new", description: "User-defined", source: "workspace", kind: "command" }],
          status: "ready",
          fetchedAt: Date.now(),
        },
      },
    });
    await act(async () =>
      root.render(
        <SlashCommandMenu root="/ws" query="" onSelect={vi.fn()} onClose={vi.fn()} />,
      ),
    );
    const rows = optionTexts(node);
    // /clear, /compact, /mcp and /btw remain in the app group; the user's /new
    // renders as a command row instead.
    expect(group(node, "chat.slashGroupApp")).toHaveLength(4);
    expect(rows.filter((text) => text?.includes("/new"))).toHaveLength(1);
    expect(group(node, "chat.slashGroupCommands").some((text) => text.includes("/new"))).toBe(true);
  });

  it("keyboard navigation crosses the kind boundary and Enter selects", async () => {
    const onSelect = vi.fn();
    const menuRef: { current: SlashCommandMenuHandle | null } = { current: null };
    await act(async () =>
      root.render(
        <SlashCommandMenu
          root="/ws"
          query=""

          onSelect={onSelect}
          onClose={vi.fn()}
          menuRef={menuRef}
        />,
      ),
    );
    // The ref is re-registered as activeIndex changes; read it fresh per
    // keypress (a cached handle closes over a stale `active`). Rows: five
    // app entries, then commands, then the skill — seven downs reach it.
    for (let i = 0; i < 7; i++) {
      act(() => {
        expect(menuRef.current!.handleKey("ArrowDown")).toBe(true);
      });
    }
    expect(node.querySelector('[data-active="true"]')?.textContent).toContain("/code-review");
    act(() => {
      expect(menuRef.current!.handleKey("Enter")).toBe(true);
    });
    expect(onSelect).toHaveBeenCalledWith(ENTRIES[2]);
  });

  it("query filters across both kinds and keeps kind grouping intact", async () => {
    await act(async () =>
      root.render(
        <SlashCommandMenu root="/ws" query="review" onSelect={vi.fn()} onClose={vi.fn()} />,
      ),
    );
    const rows = optionTexts(node);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toContain("/ccg:review");
    expect(rows[1]).toContain("/code-review");
  });
});
