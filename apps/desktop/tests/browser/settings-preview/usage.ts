/** Settings › Usage: 60 days of made-up turns, four plan limits. ?limits=none
 *  shows the page before any engine has sent its limits. */
import type { UsageQuery, UsageRow } from "@thock/ipc/usage";

const now = Date.now();
const HOUR = 3_600_000;
const q = new URLSearchParams(location.search);

const start = (endMs: number, hours: number) => endMs - hours * HOUR;
function series(engine: string, id: string, hours: number, elapsed: number, shape: number[][]) {
  const end = Math.round((now + (1 - elapsed) * hours * HOUR) / 60_000) * 60_000;
  const from = start(end, hours);
  return [`${engine}/${id}`, { engine, id, resetsAt: end / 1000, samples: shape.map(([x, v]) => [Math.round(from + x! * elapsed * hours * HOUR) - 1, v]) }];
}
// After the page's own localStorage.clear(), before it mounts.
setTimeout(() => {
  if (q.get("limits") === "none") return;
  const seen = {
    ...Object.fromEntries([
      series("claude", "five_hour", 5, 0.6, [[0.12, 4], [0.2, 12], [0.34, 16], [0.46, 30], [0.6, 36], [0.72, 53], [0.86, 59], [1, 72]]),
      series("claude", "seven_day", 168, 0.71, [[0.14, 10], [0.2, 11], [0.34, 24], [0.56, 40], [0.62, 41], [0.8, 54], [1, 61]]),
      series("codex", "five_hour", 5, 0.2, [[0.3, 2], [0.5, 8], [0.7, 9], [1, 18]]),
      series("codex", "seven_day", 168, 0.29, [[1, 27]]),
    ]),
  };
  localStorage.setItem("thock.limitSamples:v1", JSON.stringify(seen));
}, 0);

const TURNS = [3, 5, 8, 2, 0, 1, 6, 9, 11, 7, 4, 0, 2, 8, 12, 10, 6, 3, 0, 5, 9, 14, 11, 8, 2, 4, 10, 13, 7, 6];
const MODELS: [string, string, string, UsageRow["billing"], number][] = [
  ["claude", "claude-opus-5", "abc", "equivalent", 0.5],
  ["claude", "claude-sonnet-5", "def", "equivalent", 0.2],
  ["codex", "gpt-5.5-codex", "ghi", "equivalent", 0.22],
  ["kimi", "kimi-k2.5", "jkl", "spend", 0.08],
];
const key = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

function usageSummary({ query }: { query: UsageQuery }): UsageRow[] {
  const rows = new Map<string, UsageRow>();
  for (let back = 0; back < 60; back++) {
    const at = new Date(now);
    at.setDate(at.getDate() - back);
    if (at.getTime() < query.fromMs || at.getTime() >= query.toMs) continue;
    MODELS.forEach(([engine, model, session, billing, share], i) => {
      const load = TURNS[(back * 7 + i * 3) % 30]! * share;
      if (load < 0.15) return;
      const group = { day: key(at), engine, model, session: `${engine}/${session}` }[query.groupBy];
      const id = [group, billing, query.perDay && key(at), query.perDay && engine].join("|");
      const row = rows.get(id) ?? {
        key: group, billing, turns: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0,
        reportedCostUsd: 0, estimatedCostUsd: 0, unpricedTurns: 0, ...(query.perDay ? { day: key(at), engine } : {}),
      };
      row.turns += Math.ceil(load * 3);
      row.cacheReadTokens += Math.round(load * 1_000_000);
      if (engine === "codex") row.estimatedCostUsd += load * 0.9;
      else row.reportedCostUsd += load * 0.9;
      rows.set(id, row);
    });
  }
  return [...rows.values()];
}

export const answers = {
  usage_summary: (args: unknown) => usageSummary(args as { query: UsageQuery }),
};
