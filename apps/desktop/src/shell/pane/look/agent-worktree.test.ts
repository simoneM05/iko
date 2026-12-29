import { describe, expect, it } from "vitest";
import type { Message, WorktreeInfo } from "@thock/ipc";
import { agentWorktree, worktreeCommands } from "./agent-worktree";

const tree = (path: string, branch: string | null, more: Partial<WorktreeInfo> = {}): WorktreeInfo => ({ path, branch, head: "abc1234def", isMain: false, locked: false, prunable: false, ...more });
const MAIN = tree("/home/me/app", "main", { isMain: true });
const FIX = tree("/home/me/wt/fix", "fix/one");
const FIX2 = tree("/home/me/wt/fix-two", "fix/two");
const NESTED = tree("/home/me/app/.claude/worktrees/inner", "inner");
const ALL = [MAIN, FIX, FIX2, NESTED];
const tool = (text: string, more: Partial<Message> = {}) => ({ role: "tool", text, ...more }) as Message;
const where = (messages: Message[], folder = MAIN.path) => agentWorktree(messages, folder, ALL)?.branch ?? null;

describe("the worktree the agent works in", () => {
  it("is where it changed a file", () => {
    expect(where([tool("Edit", { path: "/home/me/wt/fix/src/a.ts" })])).toBe("fix/one");
    expect(where([tool("Edit", { path: "../wt/fix/src/a.ts" })])).toBe("fix/one");
    expect(where([tool("Edit", { path: "/home/me/app/.claude/worktrees/inner/a.ts" })])).toBe("inner");
  });

  it("is none when the last file changed is of the conversation's folder", () => {
    expect(where([tool("Edit", { path: "/home/me/wt/fix/a.ts" }), tool("Edit", { path: "/home/me/app/a.ts" })])).toBeNull();
  });

  it("does not change for a file of no worktree", () => {
    expect(where([tool("Edit", { path: "/home/me/wt/fix/a.ts" }), tool("Edit", { path: "/tmp/note.md" })])).toBe("fix/one");
  });

  it("is where a command runs, however the engine hands the command over", () => {
    expect(where([tool("Bash", { args: { command: "cd /home/me/wt/fix && pnpm test" } })])).toBe("fix/one");
    expect(where([tool("shell", { args: { cmd: ["bash", "-lc", "git -C /home/me/wt/fix status"] } })])).toBe("fix/one");
    expect(where([tool("cd ~/wt/fix && ls")])).toBe("fix/one");
  });

  it("is where the engine says the command runs", () => {
    for (const key of ["cwd", "workdir", "working_directory"]) expect(where([tool("shell", { args: { command: "pnpm test", [key]: "/home/me/wt/fix" } })])).toBe("fix/one");
    // Codex: the command is the label, the folder of the conversation comes with each.
    expect(where([tool("pnpm test", { args: { command: "pnpm test", cwd: "/home/me/wt/fix" } }), tool("git status", { args: { command: "git status", cwd: MAIN.path } })])).toBe("fix/one");
    expect(where([tool("shell", { args: { command: "cd ../fix-two && ls", cwd: "/home/me/wt/fix" } })])).toBe("fix/two");
  });

  it("follows a relative path from the conversation's folder", () => {
    expect(where([tool("Bash", { args: { command: "cd ../wt/fix && pnpm test" } })])).toBe("fix/one");
    expect(where([tool("Bash", { args: { command: "git -C ../wt/fix commit -m x" } })])).toBe("fix/one");
    // From wherever the shell was left: not proof of being home.
    expect(where([tool("Bash", { args: { command: "cd /home/me/wt/fix" } }), tool("Bash", { args: { command: "cd src && ls" } })])).toBe("fix/one");
  });

  it("is none when a command goes back home", () => {
    const there = tool("Bash", { args: { command: "cd /home/me/wt/fix && pnpm test" } });
    expect(where([there, tool("Bash", { args: { command: "cd /home/me/app && git merge fix/one" } })])).toBeNull();
    expect(where([there, tool("Bash", { args: { command: "git -C /home/me/app status" } })])).toBeNull();
    expect(where([tool("Bash", { args: { command: "cd /home/me/wt/fix && git push && cd /home/me/app" } })])).toBeNull();
  });

  it("does not count a folder only read", () => {
    for (const command of ["ls /home/me/wt/fix", "cat /home/me/wt/fix/a.ts", "git diff main -- /home/me/wt/fix", "echo cd /home/me/wt/fix"]) {
      expect(where([tool("Bash", { args: { command } })])).toBeNull();
    }
  });

  it("knows the edit tools of the other engines", () => {
    for (const label of ["NotebookEdit", "StrReplaceFile", "search_replace"]) expect(where([tool(label, { path: "/home/me/wt/fix/a.ts" })])).toBe("fix/one");
  });

  it("reads a quoted path, and one of Windows", () => {
    expect(where([tool("Bash", { args: { command: "bash -lc 'cd \"/home/me/wt/fix\" && ls'" } })])).toBe("fix/one");
    const win = [tree("C:/dev/app", "main"), tree("C:/dev/wt fix", "fix/win")];
    expect(agentWorktree([tool("shell", { args: { command: 'cd "C:\\dev\\wt fix"; ls' } })], "C:\\dev\\app", win)?.branch).toBe("fix/win");
  });

  it("does not take a folder for another whose name starts the same", () => {
    expect(where([tool("Bash", { args: { command: "cd /home/me/wt/fix-two && ls" } })])).toBe("fix/two");
    expect(where([tool("Bash", { args: { command: "cd /home/me/wt/fix-three" } })])).toBeNull();
  });

  it("knows a worktree just added with a path of its own", () => {
    expect(where([tool("Bash", { args: { command: "git worktree add ../wt/fix -b fix/one" } })])).toBe("fix/one");
    expect(where([tool("Bash", { args: { command: "git worktree add -b fix/one --lock ../../elsewhere/fix main" } })])).toBe("fix/one");
  });

  it("does not follow a worktree being removed", () => {
    expect(where([tool("Bash", { args: { command: "git worktree remove /home/me/wt/fix" } })])).toBeNull();
  });

  it("reads only what the agent did, not what was written", () => {
    expect(where([{ role: "assistant", text: "see /home/me/wt/fix" } as Message])).toBeNull();
  });

  it("is none for a conversation started in that worktree", () => {
    expect(where([tool("Edit", { path: "/home/me/wt/fix/a.ts" })], FIX.path)).toBeNull();
  });
});

it("counts only finished commands that change the worktrees", () => {
  expect(worktreeCommands([
    tool("Bash", { args: { command: "git -C /a worktree add ../b" }, result: "ok" }),
    tool("Bash", { args: { command: "git worktree add ../c" } }),
    tool("Bash", { args: { command: "git worktree list" }, result: "ok" }),
  ])).toBe(1);
});
