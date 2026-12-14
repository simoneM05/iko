/**
 * Memory frontend helpers: rendering must match the Rust backend (the usage bar
 * reads exactly the injected character count), structured errors become
 * localized copy, and engine capability checks trust only the backend field.
 */
import { describe, expect, it } from "vitest";
import { engineSupportsMemory, memoryErrorMessage, renderMemory } from "@thock/agents/features/bots/memory";
import type { EngineInfo, MemoryEntry } from "@thock/ipc";

function entry(id: string, content: string): MemoryEntry {
  return {
    id,
    target: "memory",
    botId: "bot-1",
    content,
    source: "agent",
    createdAt: 0,
    updatedAt: 0,
  };
}

describe("renderMemory", () => {
  it("renders one bullet line per entry, in order", () => {
    expect(renderMemory([entry("1", "Project uses pnpm"), entry("2", "Start command is pnpm dev")])).toBe(
      "- Project uses pnpm\n- Start command is pnpm dev",
    );
    expect(renderMemory([])).toBe("");
  });
});

describe("engineSupportsMemory", () => {
  const engines = [
    { id: "claude", supportsMemory: true },
    { id: "kimi", supportsMemory: false },
    { id: "pi" },
  ] as EngineInfo[];
  it("reads the backend field, defaulting to false", () => {
    expect(engineSupportsMemory(engines, "claude")).toBe(true);
    expect(engineSupportsMemory(engines, "kimi")).toBe(false);
    expect(engineSupportsMemory(engines, "pi")).toBe(false);
    expect(engineSupportsMemory(engines, "unknown")).toBe(false);
  });
});

describe("memoryErrorMessage", () => {
  it("maps the capacity refusal to usage", () => {
    const text = memoryErrorMessage({ code: "limit", message: "memory is full", used: 2410, limit: 2200 });
    expect(text).toContain("2410");
    expect(text).toContain("2200");
  });

  it("names the scan category and keeps the detail", () => {
    const text = memoryErrorMessage({
      code: "scan",
      message: 'injection: ignore previous instructions ("忽略之前的指令")',
      kind: "injection",
    });
    expect(text).toContain("prompt injection");
    expect(text).toContain("忽略之前的指令");
  });

  it("accepts a JSON-string error (older bridge shape)", () => {
    const text = memoryErrorMessage(JSON.stringify({ code: "empty", message: "must not be empty" }));
    expect(text).toContain("must not be empty");
  });

  it("falls back to the raw message for unknown shapes", () => {
    expect(memoryErrorMessage(new Error("boom"))).toBe("boom");
    expect(memoryErrorMessage("plain text")).toBe("plain text");
  });
});
