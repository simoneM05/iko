import { afterEach, describe, expect, it } from "vitest";
import { adjacentConversation, conversationIds } from "./use-shell-shortcuts";
import { sidebarListKey } from "./sidebar/ProjectSidebar";
import { shouldTypeIntoComposer } from "./AppShell";
import type { AiChatRepoSection } from "@thock/chat/components/application/ai-chat/sidebar-types";

describe("conversation cycling", () => {
  const sections = [
    {
      id: null,
      name: "",
      repos: [
        { threads: [{ id: "a" }, { id: "b" }], worktrees: [{ threads: [{ id: "c" }] }] },
        { threads: [{ id: null }, { id: "d" }] },
      ],
    },
  ] as unknown as AiChatRepoSection[];

  it("lists conversations in sidebar order, worktrees after their project", () => {
    expect(conversationIds(sections)).toEqual(["a", "b", "c", "d"]);
  });

  it("steps and wraps around both ends", () => {
    const ids = ["a", "b", "c"];
    expect(adjacentConversation(ids, "a", 1)).toBe("b");
    expect(adjacentConversation(ids, "c", 1)).toBe("a");
    expect(adjacentConversation(ids, "a", -1)).toBe("c");
  });

  it("starts at an end when nothing is open, and does nothing with no conversations", () => {
    expect(adjacentConversation(["a", "b"], null, 1)).toBe("a");
    expect(adjacentConversation(["a", "b"], "gone", -1)).toBe("b");
    expect(adjacentConversation([], null, 1)).toBeNull();
  });
});

describe("sidebar arrow keys", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  function list() {
    document.body.innerHTML = `
      <div id="list">
        <button data-nav-row="project" aria-expanded="true">P1</button>
        <button data-nav-row="conversation">c1</button>
        <button data-nav-row="conversation">c2</button>
        <button data-nav-row="project" aria-expanded="false">P2</button>
      </div>`;
    const root = document.getElementById("list")!;
    return { root, rows: Array.from(root.querySelectorAll<HTMLButtonElement>("button")) };
  }

  it("moves focus up and down, clamped at the ends, with Home and End", () => {
    const { root, rows } = list();
    expect(sidebarListKey(root, rows[0]!, "ArrowDown")).toBe(true);
    expect(document.activeElement).toBe(rows[1]);
    sidebarListKey(root, rows[0]!, "ArrowUp");
    expect(document.activeElement).toBe(rows[0]);
    sidebarListKey(root, rows[0]!, "End");
    expect(document.activeElement).toBe(rows[3]);
    sidebarListKey(root, rows[3]!, "Home");
    expect(document.activeElement).toBe(rows[0]);
  });

  it("Left on a conversation goes to its project; Right opens a closed project", () => {
    const { root, rows } = list();
    expect(sidebarListKey(root, rows[2]!, "ArrowLeft")).toBe(true);
    expect(document.activeElement).toBe(rows[0]);
    let clicked = 0;
    rows[3]!.addEventListener("click", () => clicked++);
    expect(sidebarListKey(root, rows[3]!, "ArrowRight")).toBe(true);
    expect(clicked).toBe(1);
  });

  it("ignores keys outside its rows", () => {
    const { root } = list();
    expect(sidebarListKey(root, document.body, "ArrowDown")).toBe(false);
    expect(sidebarListKey(root, root.querySelector("button")!, "a")).toBe(false);
  });
});

describe("typing with nothing focused goes to the composer", () => {
  const key = (k: string, mods: Partial<KeyboardEvent> = {}) => ({
    key: k,
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    isComposing: false,
    defaultPrevented: false,
    ...mods,
  });
  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("takes printable keys only from the page body", () => {
    expect(shouldTypeIntoComposer(key("a"), document.body)).toBe(true);
    expect(shouldTypeIntoComposer(key("A"), null)).toBe(true);
    const button = document.createElement("button");
    document.body.appendChild(button);
    expect(shouldTypeIntoComposer(key("a"), button)).toBe(false);
  });

  it("leaves shortcuts, special keys, space, IME and modals alone", () => {
    expect(shouldTypeIntoComposer(key("k", { ctrlKey: true }), document.body)).toBe(false);
    expect(shouldTypeIntoComposer(key("Enter"), document.body)).toBe(false);
    expect(shouldTypeIntoComposer(key(" "), document.body)).toBe(false);
    expect(shouldTypeIntoComposer(key("a", { isComposing: true }), document.body)).toBe(false);
    document.body.innerHTML = '<div role="dialog" aria-modal="true"></div>';
    expect(shouldTypeIntoComposer(key("a"), document.body)).toBe(false);
  });
});
