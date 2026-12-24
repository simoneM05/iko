// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { showNewChat } from "@thock/chat/features/chat/new-chat-cue";

const lit: Element[] = [];
const frames = () => new Promise((r) => setTimeout(r, 60));

beforeEach(() => {
  lit.length = 0;
  vi.stubGlobal("CSS", { escape: (s: string) => s.replace(/[^\w-]/g, (c) => `\\${c}`) });
  Element.prototype.animate = function () {
    lit.push(this);
    return {} as Animation;
  };
  document.body.innerHTML =
    '<button id="row" data-thread-id="new:claude:/r"></button><input id="terminal"><div id="box" data-composer><textarea id="field"></textarea></div>';
});
afterEach(() => {
  delete (Element.prototype as { animate?: unknown }).animate;
  vi.unstubAllGlobals();
});
const field = () => document.getElementById("field")!;
const ref = { current: { focus: () => field().focus() } } as never;

it("takes the cursor out of another field and lights up the conversation already open (#71)", async () => {
  document.getElementById("terminal")!.focus();
  showNewChat(ref, "new:claude:/r");
  await frames();
  expect(document.activeElement).toBe(field());
  expect(lit.map((e) => e.id)).toEqual(["row", "box"]);
});

it("answers again when the cursor is already there", async () => {
  field().focus();
  showNewChat(ref, "new:claude:/r");
  showNewChat(ref, "new:claude:/r");
  await frames();
  expect(lit).toHaveLength(4);
});

it("only moves the cursor when the conversation is a new one", async () => {
  showNewChat(ref, null);
  await frames();
  expect(document.activeElement).toBe(field());
  expect(lit).toEqual([]);
});
