import { describe, expect, it } from "vitest";
import { processFacts, toolCommand, toolLine } from "@thock/chat/features/chat/components/tool-line";
import type { ProcessItem } from "@thock/chat/features/chat/components/timeline-rows";

const tool = (text: string, extra: Partial<ProcessItem> = {}): ProcessItem => ({ type: "tool", text, ...extra });

describe("tool line", () => {
  it.each([
    ["Bash", { command: "git status" }, "shell", "", "git status"],
    ["exec_command npm test", undefined, "shell", "", "exec_command npm test"],
    ["Grep", { pattern: "foo" }, "search", "Grep", "foo"],
    ["WebFetch", { url: "https://a.b" }, "web", "WebFetch", "https://a.b"],
    ["Read", { file_path: "/a" }, "read", "Read", ""],
    ["Task", { prompt: "x" }, "agent", "Task", ""],
    ["mcp__x__y", undefined, "other", "mcp__x__y", ""],
  ] as const)("reads %s", (name, args, kind, verb, text) => {
    expect(toolLine(tool(name, { args }))).toMatchObject({ kind, verb, text });
  });

  it("writes a long script on one line and copies it whole", () => {
    const command = "cat <<'E'\n" + "row 🙂\n".repeat(200) + "E";
    const item = tool("Bash", { args: { command } });
    expect(toolLine(item).text).not.toContain("\n");
    expect(toolLine(item).text.length).toBeLessThanOrEqual(400);
    expect(toolCommand(item)).toBe(command);
  });

  it("tells a failure from an output that talks about one", () => {
    expect(toolLine(tool("Bash", { result: "Exit code 1\nboom" })).failed).toBe(true);
    expect(toolLine(tool("Bash", { result: { exit_code: 2 } })).failed).toBe(true);
    expect(toolLine(tool("Bash", { result: "the log says: Exit code 1" })).failed).toBe(false);
    expect(toolLine(tool("Bash", { result: { exit_code: 0, stderr: "warning" } })).failed).toBe(false);
  });

  it("reads the calls of the local engine", () => {
    expect(toolLine(tool("list_files")).kind).toBe("search");
    expect(toolLine(tool("read_file", { path: "a.csv" })).kind).toBe("read");
    expect(toolLine(tool("search_text", { args: { query: "total" } }))).toMatchObject({ kind: "search", text: "total" });
    expect(toolLine(tool("write_file", { args: { path: "b.csv", content: "a\nb" } }))).toMatchObject({ kind: "edit", stat: { additions: 2, deletions: 0 } });
  });

  it("names a run after its heaviest call and its last outcome", () => {
    const items = [
      { type: "thinking" as const, text: "hm" },
      tool("Read"),
      tool("Edit", { result: "Exit code 1" }),
      tool("Bash", { args: { command: "ls" }, result: "ok" }),
      tool("Task", { args: { prompt: "x" } }),
    ];
    expect(processFacts({ kind: "process", firstSeq: 1, items })).toEqual({ tools: 3, agents: 1, kind: "agent", failed: false });
  });
});
