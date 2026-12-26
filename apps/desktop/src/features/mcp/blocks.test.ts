import { describe, expect, it, vi } from "vitest";
import type { McpConfigEntry, McpEngineInventory, McpProbeState } from "@thock/mcp/features/mcp/types";

vi.mock("@thock/mcp/features/mcp/api", () => ({ mcpApi: {} }));

import { parseServerLine, serverBlocks, serverName } from "@thock/mcp/features/mcp/blocks";
import { serviceOf } from "@thock/mcp/features/mcp/services";

const entry = (over: Partial<McpConfigEntry> = {}) =>
  ({ id: "claude_user:x", name: "x", engine: "claude", enabled: true, url: "https://x.test/mcp", command: null, workspaceFile: false, version: "v", headerKeys: [], ...over }) as McpConfigEntry;

describe("parseServerLine", () => {
  it("reads addresses and commands, and refuses an open quote", () => {
    expect(parseServerLine(" https://a.test/mcp ")).toEqual({ url: "https://a.test/mcp" });
    expect(parseServerLine(`node "/my tools/a.js" --name='b c'`)).toEqual({ command: "node", args: ["/my tools/a.js", "--name=b c"] });
    expect(parseServerLine(`node "/my tools/a.js`)).toBeNull();
    expect(parseServerLine("https://")).toBeNull();
    expect(parseServerLine("  ")).toBeNull();
  });

  it("gives a name the CLIs accept and that is free", () => {
    expect(serverName({ url: "https://mcp.linear.app/mcp" }, [])).toBe("linear");
    expect(serverName({ url: "https://mcp.linear.app/mcp" }, ["linear", "linear-2"])).toBe("linear-3");
    expect(serverName({ command: "npx", args: ["-y", "@scope/mcp-files@1.2.0"] }, [])).toBe("mcp-files");
    for (const url of ["https://127.0.0.1/", "https://xn--e1afmkfd.test/"]) expect(serverName({ url }, [])).toMatch(/^[a-zA-Z0-9_-]+$/);
  });
});

describe("serviceOf", () => {
  it("goes by the address, never by a lookalike", () => {
    expect(serviceOf("whatever", entry({ url: "https://mcp.stripe.com" }))).toBe("stripe");
    expect(serviceOf("stripe", entry({ url: "https://stripe.com.evil.test/mcp" }))).toBeNull();
    expect(serviceOf("stripe", entry({ url: "https://notstripe.com/mcp" }))).toBeNull();
  });

  it("trusts a name only in the user's own config", () => {
    expect(serviceOf("github", entry({ url: null, command: "npx" }))).toBe("github");
    expect(serviceOf("github", entry({ url: null, command: "npx", workspaceFile: true }))).toBeNull();
  });
});

describe("the state of a signed-in server", () => {
  const probe = { "claude_user:x": { version: "v", checkedAt: 1, result: { status: "needs_auth", message: null, tools: [], toolCount: 0, serverName: null, protocolVersion: null, elapsedMs: 1 } } } as Record<string, McpProbeState>;
  const state = (done: Record<string, number>, runtime: string | null, collectedAt = 0) => serverBlocks({
    config: { entries: [entry()], errors: [] },
    runtime: { status: runtime ? "ready" : "no_session", collectedAt, entries: runtime ? [{ name: "x", status: runtime, toolNames: [], resourcesCount: 0, templatesCount: 0 }] : [] },
  } as unknown as McpEngineInventory, probe, {}, { waiting: {}, done })[0].state;

  it("believes the sign-in until a later session says otherwise", () => {
    expect(state({}, null)).toBe("auth");
    expect(state({ "claude_user:x": 100 }, null)).toBe("signedIn");
    expect(state({ "claude_user:x": 100 }, "needs-auth", 50)).toBe("signedIn");
    expect(state({ "claude_user:x": 100 }, "needs-auth", 150)).toBe("auth");
    expect(state({}, "connected", 50)).toBe("ready");
  });
});
