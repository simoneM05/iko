import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { UsageQuery, UsageRow } from "@thock/ipc/usage";

const { usageSummary } = vi.hoisted(() => ({
  usageSummary: vi.fn<(query: UsageQuery) => Promise<UsageRow[]>>(),
}));
vi.mock("@thock/ipc/usage", () => ({
  usageSummary,
  usageSessionTotal: vi.fn(async () => null),
}));
vi.mock("@thock/ipc", () => ({
  ipc: new Proxy({}, { get: () => async () => null }),
}));

import i18n from "@thock/i18n";
import type { SessionMeta } from "@thock/ipc";
import { useChatStore } from "@thock/chat/features/chat/store";
import { UsageSection, periodRange } from "@thock/settings/features/settings/UsageSection";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function row(key: string, extra: Partial<UsageRow> = {}): UsageRow {
  return {
    key,
    turns: 2,
    inputTokens: 1000,
    outputTokens: 500,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    reportedCostUsd: 1.2,
    estimatedCostUsd: 0,
    unpricedTurns: 0,
    ...extra,
  };
}

function todayKey(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

let container: HTMLDivElement;
let root: Root;

beforeEach(async () => {
  await i18n.changeLanguage("it");
  usageSummary.mockReset();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  useChatStore.setState({ sessions: [] });
  await i18n.changeLanguage("en");
});

async function render() {
  await act(async () => {
    root.render(<UsageSection />);
  });
}

describe("Uso e costi page", () => {
  it("renders the total, the day bars and the three tables from usageSummary", async () => {
    useChatStore.setState({
      sessions: [
        { engine: "claude", sessionId: "abc", title: "Rifare il footer", customTitle: null } as SessionMeta,
      ],
    });
    usageSummary.mockImplementation(async ({ groupBy }) => {
      switch (groupBy) {
        case "day":
          return [row(todayKey(), { turns: 3, estimatedCostUsd: 0.3 })];
        case "engine":
          return [
            row("claude", { turns: 2 }),
            row("codex", { turns: 1, reportedCostUsd: 0, estimatedCostUsd: 0.3, unpricedTurns: 1 }),
          ];
        case "model":
          return [row("claude-opus-4"), row("gpt-5", { reportedCostUsd: 0, estimatedCostUsd: 0.3 })];
        case "session":
          return [row("claude/abc"), row("codex/zzz-123", { reportedCostUsd: 0, estimatedCostUsd: 0.3 })];
      }
    });
    await render();

    // One query per grouping, all over the default 7-day range.
    expect(usageSummary).toHaveBeenCalledTimes(4);
    const range = periodRange("7d", Date.now());
    expect(usageSummary.mock.calls.map(([q]) => q.groupBy).sort()).toEqual(["day", "engine", "model", "session"]);
    expect(usageSummary.mock.calls[0]![0]).toMatchObject(range);

    const total = container.querySelector("[data-usage-total]")!.textContent!;
    expect(total).toContain("Turni 3");
    // Part of the period is our estimate: the total carries "~".
    expect(total).toMatch(/Costo ~1,50\s\$/);
    expect(total).toContain("1 turno senza prezzo");

    expect(container.querySelectorAll("[data-usage-day]")).toHaveLength(7);
    const rows = [...container.querySelectorAll("[data-usage-row]")].map((el) => el.textContent ?? "");
    expect(rows).toHaveLength(6);
    expect(rows.some((r) => r.startsWith("Claude Code") && /1,20\s\$/.test(r) && !r.includes("~"))).toBe(true);
    expect(rows.some((r) => r.startsWith("gpt-5") && r.includes("~0,30"))).toBe(true);
    // Conversation: the title when the chat store has it, else the id.
    expect(rows.some((r) => r.startsWith("Rifare il footer"))).toBe(true);
    expect(rows.some((r) => r.startsWith("zzz-123"))).toBe(true);
    expect(container.querySelector("[data-usage-empty]")).toBeNull();
  });

  it("refetches when the period changes, and says so when nothing was recorded", async () => {
    usageSummary.mockResolvedValue([]);
    await render();
    expect(container.querySelector("[data-usage-empty]")?.textContent).toBe(
      "Nessun turno registrato in questo periodo",
    );
    const today = [...container.querySelectorAll('[role="radio"]')].find((el) => el.textContent === "Oggi")!;
    await act(async () => {
      (today as HTMLElement).click();
    });
    expect(usageSummary).toHaveBeenCalledTimes(8);
    expect(usageSummary.mock.calls[4]![0]).toMatchObject(periodRange("today", Date.now()));
  });
});
