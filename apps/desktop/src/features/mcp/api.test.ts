import { beforeEach, describe, expect, it, vi } from "vitest";
import type { McpConfigEntry, McpServerInput } from "@thock/mcp/features/mcp/types";

const transport = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@thock/ipc/transport", () => ({ invoke: transport.invoke, isWeb: false, listen: async () => () => {} }));

import { mcpApi } from "@thock/mcp/features/mcp/api";

const entry = {
  id: "claude_user:api",
  version: "file-version",
  entryVersion: "entry-version",
} as McpConfigEntry;
const input = { name: "api", transport: "stdio", command: "node" } as McpServerInput;
const sentVersion = () => transport.invoke.mock.lastCall?.[1].request.version;

describe("mcpApi versions", () => {
  beforeEach(() => {
    transport.invoke.mockReset();
    transport.invoke.mockResolvedValue({});
  });

  it("edit, delete and echo use the entry version: changes elsewhere in the same file are not a conflict", async () => {
    await mcpApi.getRawEntry(entry, null, null);
    expect(sentVersion()).toBe("entry-version");
    await mcpApi.updateEntry(entry, input, null);
    expect(sentVersion()).toBe("entry-version");
    await mcpApi.deleteEntry(entry, null);
    expect(sentVersion()).toBe("entry-version");
  });

  it("falls back to the file version without an entry version; enable/disable still uses the file version", async () => {
    await mcpApi.deleteEntry({ ...entry, entryVersion: undefined }, null);
    expect(sentVersion()).toBe("file-version");
    await mcpApi.setEnabled(entry, false, null);
    expect(sentVersion()).toBe("file-version");
  });
});
