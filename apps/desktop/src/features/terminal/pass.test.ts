// @vitest-environment node
import { expect, it } from "vitest";
import { commandItem, MAX_PASSED_CHARS } from "@thock/terminal/features/terminal/blocks/pass";
import type { CommandBlock } from "@thock/terminal/features/terminal/blocks/session";

it("an agent gets the end of a long output, from a whole line, and is told so", () => {
  const block: CommandBlock = {
    id: 1, command: "make\nmake test", cwd: "/repo", status: "running", startedAt: 0, endedAt: null, exit: null, truncated: false, url: null,
    lines: Array.from({ length: 5000 }, (_, i) => ({ id: i, text: `line number ${i}`, spans: [] })),
  };
  const item = commandItem(block);
  if (item.kind !== "text") throw new Error("expected text");
  expect(item.name).toBe("$ make …");
  expect(item.text.length).toBeLessThan(MAX_PASSED_CHARS + 200);
  expect(item.text).toContain("Command: make\nmake test\nResult: still running\n\nOutput (only its end):\nline number ");
  expect(item.text.endsWith("line number 4999")).toBe(true);
});
