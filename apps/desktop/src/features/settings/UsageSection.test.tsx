import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { UsageQuery, UsageRow } from "@thock/ipc/usage";

const { usageSummary, settings, updateAppSettings } = vi.hoisted(() => ({
  usageSummary: vi.fn<(query: UsageQuery) => Promise<UsageRow[]>>(),
  settings: { current: {} as Record<string, unknown> },
  updateAppSettings: vi.fn(async (next: Record<string, unknown>) => {
    settings.current = next;
  }),
}));
vi.mock("@thock/ipc/usage", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@thock/ipc/usage")>()),
  usageSummary,
  usageSessionTotal: vi.fn(async () => []),
}));
vi.mock("@thock/ipc", () => ({
  ipc: new Proxy(
    {},
    {
      get: (_, name) =>
        name === "getAppSettings"
          ? async () => ({ ...settings.current })
          : name === "updateAppSettings"
            ? updateAppSettings
            : async () => null,
    },
  ),
}));

import i18n from "@thock/i18n";
import type { SessionMeta } from "@thock/ipc";
import { useChatStore } from "@thock/chat/features/chat/store";
import { UsageSection, periodRange } from "@thock/settings/features/settings/UsageSection";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function row(key: string, extra: Partial<UsageRow> = {}): UsageRow {
  return {
    key,
    billing: "spend",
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
  updateAppSettings.mockClear();
  settings.current = { theme: "dark", billingOverrides: { codex: "subscription" } };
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

const radio = (label: string, name: string) =>
  [...container.querySelectorAll<HTMLElement>(`[aria-label$="${name}"] [role="radio"]`)].find(
    (el) => el.textContent === label,
  )!;

describe("Uso e costi page", () => {
  it("shows three totals that are never summed, and a type column", async () => {
    useChatStore.setState({
      sessions: [
        { engine: "claude", sessionId: "abc", title: "Rifare il footer", customTitle: null } as SessionMeta,
      ],
    });
    usageSummary.mockImplementation(async ({ groupBy }) => {
      switch (groupBy) {
        case "day":
          return [
            row(todayKey(), { turns: 3, reportedCostUsd: 0, estimatedCostUsd: 0.3 }),
            row(todayKey(), { billing: "equivalent", turns: 2 }),
          ];
        case "engine":
          return [
            row("claude", { billing: "equivalent", turns: 2 }),
            row("claude", { turns: 1, reportedCostUsd: 0.5 }),
            row("codex", { turns: 1, reportedCostUsd: 0, estimatedCostUsd: 0.3, unpricedTurns: 1 }),
            row("ollama", { billing: "local", reportedCostUsd: 0, inputTokens: 20_000, outputTokens: 4000 }),
          ];
        case "model":
          return [row("claude-opus-4", { billing: "equivalent" }), row("gpt-5", { reportedCostUsd: 0, estimatedCostUsd: 0.3 })];
        case "session":
          return [
            row("claude/abc", { billing: "equivalent" }),
            row("codex/zzz-123", { reportedCostUsd: 0, estimatedCostUsd: 0.3 }),
          ];
      }
    });
    await render();

    // One query per grouping, all over the default 7-day range.
    expect(usageSummary).toHaveBeenCalledTimes(4);
    const range = periodRange("7d", Date.now());
    expect(usageSummary.mock.calls.map(([q]) => q.groupBy).sort()).toEqual(["day", "engine", "model", "session"]);
    expect(usageSummary.mock.calls[0]![0]).toMatchObject(range);

    const total = container.querySelector("[data-usage-total]")!.textContent!;
    expect(total).toContain("Turni 6");
    const totalOf = (b: string) => container.querySelector(`[data-usage-total-billing="${b}"]`)!.textContent!;
    // Spend: 0.50 reported + 0.30 estimated, so "~".
    expect(totalOf("spend")).toMatch(/^Spesa ~0,80\s\$$/);
    expect(totalOf("equivalent")).toMatch(/^Equivalente abbonamenti 1,20\s\$$/);
    expect(totalOf("local")).toMatch(/^Locale 24/);
    expect(total).toContain("1 turno senza prezzo");

    // The day bars follow the period's main billing (spend here).
    expect(container.textContent).toContain("Per giorno · Spesa");
    expect(container.querySelectorAll("[data-usage-day]")).toHaveLength(7);
    expect(container.querySelector(`[data-usage-day="${todayKey()}"]`)!.textContent).toMatch(/~0,30\s\$$/);

    const rows = [...container.querySelectorAll<HTMLElement>("[data-usage-row]")];
    expect(rows).toHaveLength(8);
    const claude = rows.filter((r) => r.textContent!.startsWith("Claude Code"));
    expect(claude.map((r) => r.dataset.billing).sort()).toEqual(["equivalent", "spend"]);
    const equiv = claude.find((r) => r.dataset.billing === "equivalent")!.textContent!;
    expect(equiv).toContain("Abbonamento");
    expect(equiv).toMatch(/1,20\s\$ equiv\.$/);
    expect(rows.some((r) => r.textContent!.startsWith("gpt-5") && r.textContent!.includes("~0,30"))).toBe(true);
    // Conversation: the title when the chat store has it, else the id.
    expect(rows.some((r) => r.textContent!.startsWith("Rifare il footer"))).toBe(true);
    expect(rows.some((r) => r.textContent!.startsWith("zzz-123"))).toBe(true);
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

  it("saves the monthly budget on top of the other settings; empty turns it off", async () => {
    usageSummary.mockResolvedValue([]);
    await render();
    const input = container.querySelector<HTMLInputElement>('input[aria-label="Budget mensile"]')!;
    expect(input.value).toBe("");
    const type = async (value: string) => {
      await act(async () => {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
        setter.call(input, value);
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await act(async () => {
        input.focus();
        input.blur();
      });
    };
    await type("50");
    expect(updateAppSettings).toHaveBeenLastCalledWith(
      expect.objectContaining({ theme: "dark", monthlyBudgetUsd: 50, billingOverrides: { codex: "subscription" } }),
    );
    await type("-3");
    expect(updateAppSettings).toHaveBeenCalledTimes(1);
    expect(input.value).toBe("50");
    await type("");
    expect(updateAppSettings).toHaveBeenLastCalledWith(expect.objectContaining({ monthlyBudgetUsd: null }));
  });

  it("lists Claude and Codex with their saved billing choice and saves a new one", async () => {
    usageSummary.mockResolvedValue([]);
    await render();
    const checked = (name: string) =>
      container.querySelector(`[aria-label$="${name}"] [role="radio"][aria-checked="true"]`)?.textContent;
    expect(checked("Claude Code")).toBe("Automatico");
    expect(checked("Codex CLI")).toBe("Abbonamento");
    await act(async () => {
      radio("API", "Claude Code").click();
    });
    expect(checked("Claude Code")).toBe("API");
    expect(updateAppSettings).toHaveBeenLastCalledWith(
      expect.objectContaining({ billingOverrides: { codex: "subscription", claude: "api" } }),
    );
    await act(async () => {
      radio("Automatico", "Codex CLI").click();
    });
    expect(updateAppSettings).toHaveBeenLastCalledWith(
      expect.objectContaining({ billingOverrides: { claude: "api" } }),
    );
  });
});
