import { describe, expect, it } from "vitest";
import fc from "fast-check";
import i18n from "@thock/i18n";
import type { Billing, UsageRow } from "@thock/ipc/usage";
import {
  addParts,
  addTurn,
  budgetLevel,
  diffParts,
  emptyParts,
  formatPart,
  headlineBilling,
  liveTurnFromUsage,
  monthRange,
  partsFromRows,
  type CostParts,
  type LiveTurn,
} from "@thock/chat/features/chat/cost-counter";

const en = i18n.getFixedT("en");
const it_ = i18n.getFixedT("it");

function row(billing: Billing, patch: Partial<UsageRow> = {}): UsageRow {
  return {
    key: "claude",
    billing,
    turns: 1,
    inputTokens: 100,
    outputTokens: 10,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    reportedCostUsd: 0,
    estimatedCostUsd: 0,
    unpricedTurns: 0,
    ...patch,
  };
}

describe("cost parts", () => {
  it("sum rows per billing and never across billings", () => {
    const parts = partsFromRows([
      row("spend", { turns: 2, reportedCostUsd: 1, estimatedCostUsd: 0.5 }),
      row("equivalent", { turns: 3, reportedCostUsd: 2 }),
      row("equivalent", { key: "codex", estimatedCostUsd: 0.25, unpricedTurns: 1, turns: 2 }),
      row("local", { inputTokens: 5000, outputTokens: 7000 }),
    ]);
    expect(parts.spend).toEqual({ usd: 1.5, estimated: true, turns: 2, tokens: 110, unpriced: 0 });
    expect(parts.equivalent).toEqual({ usd: 2.25, estimated: true, turns: 5, tokens: 220, unpriced: 1 });
    expect(parts.local).toEqual({ usd: 0, estimated: false, turns: 1, tokens: 12000, unpriced: 0 });
  });

  it("the headline is spend, then the equivalent, then local; none without turns", () => {
    const parts = emptyParts();
    expect(headlineBilling(parts)).toBeNull();
    parts.local.turns = 1;
    expect(headlineBilling(parts)).toBe("local");
    parts.equivalent.turns = 1;
    expect(headlineBilling(parts)).toBe("equivalent");
    parts.spend.turns = 1;
    expect(headlineBilling(parts)).toBe("spend");
  });

  it("read once + live turns since the read = every turn, counted once", () => {
    const turn = fc.record({
      billing: fc.constantFrom<Billing>("spend", "equivalent", "local"),
      usd: fc.option(fc.integer({ min: 0, max: 500 }).map((c) => c / 100), { nil: null }),
      estimated: fc.boolean(),
      tokens: fc.integer({ min: 0, max: 10_000 }),
    }) as fc.Arbitrary<LiveTurn>;
    fc.assert(
      fc.property(fc.array(turn, { maxLength: 30 }), fc.nat(), (turns, at) => {
        const cut = turns.length === 0 ? 0 : at % (turns.length + 1);
        const fold = (list: LiveTurn[]) => list.reduce<CostParts>(addTurn, emptyParts());
        // The ledger read sees the first `cut` turns; the live store saw them too.
        const ledger = fold(turns.slice(0, cut));
        const liveAtRead = fold(turns.slice(0, cut));
        const liveNow = fold(turns);
        const shown = addParts(ledger, diffParts(liveNow, liveAtRead));
        const all = fold(turns);
        for (const b of ["spend", "equivalent", "local"] as const) {
          expect(shown[b].turns).toBe(all[b].turns);
          expect(shown[b].tokens).toBe(all[b].tokens);
          expect(shown[b].unpriced).toBe(all[b].unpriced);
          expect(shown[b].usd).toBeCloseTo(all[b].usd, 9);
        }
      }),
    );
  });

  it("a done usage becomes a live turn only when the backend stamped it", () => {
    expect(liveTurnFromUsage({ input_tokens: 4 })).toBeNull();
    expect(liveTurnFromUsage(null)).toBeNull();
    expect(
      liveTurnFromUsage({ input_tokens: 4, output_tokens: 1, cost_usd: 0.2, cost_estimated: true, billing: "local" }),
    ).toEqual({ billing: "local", usd: 0.2, estimated: true, tokens: 5 });
    // An unknown billing (older backend) counts as spend, like the database.
    expect(liveTurnFromUsage({ cost_usd: null })).toEqual({
      billing: "spend",
      usd: null,
      estimated: false,
      tokens: 0,
    });
  });
});

describe("the counter's number", () => {
  const part = (usd: number, patch: Partial<CostParts["spend"]> = {}) => ({
    usd,
    estimated: false,
    turns: 2,
    tokens: 12_345,
    unpriced: 0,
    ...patch,
  });

  it("spend in dollars, the equivalent marked, local in tokens, ~ only for estimates", () => {
    expect(formatPart("spend", part(0.42), "en", en)).toBe("$0.42");
    expect(formatPart("spend", part(0.42, { estimated: true }), "en", en)).toBe("~$0.42");
    expect(formatPart("equivalent", part(0.42), "en", en)).toBe("$0.42 equiv.");
    expect(formatPart("local", part(0), "en", en)).toBe("12.3K tokens");
    expect(formatPart("equivalent", part(1.5), "it", it_)).toMatch(/^1,50\s\$ equiv\.$/);
    expect(formatPart("local", part(0), "it", it_)).toMatch(/token$/);
  });

  it("turns that all lack a price show their tokens, not a fake $0.00", () => {
    expect(formatPart("spend", part(0, { unpriced: 2 }), "en", en)).toBe("12.3K tokens");
    expect(formatPart("spend", part(0.3, { unpriced: 1 }), "en", en)).toBe("$0.30");
  });
});

describe("monthly budget", () => {
  it("off without a budget; amber from 80%, red from 100%", () => {
    expect(budgetLevel(10, null)).toBeNull();
    expect(budgetLevel(10, 0)).toBeNull();
    expect(budgetLevel(10, -1)).toBeNull();
    expect(budgetLevel(39.99, 50)).toBe("normal");
    expect(budgetLevel(40, 50)).toBe("warn");
    expect(budgetLevel(49.99, 50)).toBe("warn");
    expect(budgetLevel(50, 50)).toBe("full");
    expect(budgetLevel(80, 50)).toBe("full");
  });

  it("the month starts on the 1st, local time, and includes now", () => {
    const now = new Date(2026, 11, 17, 15, 30).getTime();
    const range = monthRange(now);
    expect(new Date(range.fromMs)).toEqual(new Date(2026, 11, 1));
    expect(range.toMs).toBeGreaterThan(now);
  });
});
