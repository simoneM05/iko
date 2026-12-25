// @vitest-environment node
import { describe, expect, it } from "vitest";
import type { RateLimitsPayload, RateLimitWindow } from "@thock/ipc/usage";
import {
  engineLeft,
  formatResetTime,
  limitLevel,
  limitsOverview,
  mainWindow,
  pressingWindow,
  timeToReset,
  worseLevel,
} from "@thock/chat/features/chat/usage-limit-rules";

/**
 * Top-bar limits icon (#110): what the closed icon shows and what the panel
 * lists, from the per-engine snapshots the `rate_limits` event leaves in the
 * store. Plain logic, no store and no IPC.
 */

const NOW = new Date(2026, 11, 15, 9, 0).getTime(); // Tuesday 15 Dec 2026, 09:00 local
const sec = (ms: number) => Math.floor(ms / 1000);
const LATER = sec(NOW) + 3600;

function win(id: string, usedPercent: number | null, extra: Partial<RateLimitWindow> = {}): RateLimitWindow {
  return { id, usedPercent, resetsAt: LATER, ...extra };
}

function snap(engine: string, windows: RateLimitWindow[]): RateLimitsPayload {
  return { engine, windows, receivedAt: NOW };
}

describe("limitsOverview", () => {
  it("no data: no peak and no engine (grey empty ring)", () => {
    expect(limitsOverview({}, NOW)).toEqual({ peak: null, engines: [] });
    expect(limitsOverview({ claude: snap("claude", []) }, NOW)).toEqual({ peak: null, engines: [] });
  });

  it("the peak is the highest percent among all windows of all engines", () => {
    const overview = limitsOverview(
      {
        claude: snap("claude", [win("five_hour", 42), win("seven_day", 12), win("seven_day_opus", 61)]),
        codex: snap("codex", [win("codex:codex:300", 55), win("codex:codex:10080", 30)]),
      },
      NOW,
    );
    expect(overview.peak).toEqual({ percent: 61, level: "normal" });
    expect(overview.engines.map((e) => e.engine)).toEqual(["claude", "codex"]);
    // Every window, in popover order.
    expect(overview.engines[0].rows.map((r) => r.window.id)).toEqual(["five_hour", "seven_day", "seven_day_opus"]);
    expect(overview.engines[1].rows.map((r) => r.percent)).toEqual([55, 30]);
  });

  it("the peak can come from the second engine", () => {
    const overview = limitsOverview(
      { claude: snap("claude", [win("five_hour", 10)]), codex: snap("codex", [win("codex:codex:300", 88)]) },
      NOW,
    );
    expect(overview.peak).toEqual({ percent: 88, level: "full" });
  });

  it("a warning status on a lower window still colours the ring", () => {
    const overview = limitsOverview(
      {
        claude: snap("claude", [win("five_hour", 20, { status: "allowed_warning" })]),
        codex: snap("codex", [win("codex:codex:300", 50)]),
      },
      NOW,
    );
    expect(overview.peak).toEqual({ percent: 50, level: "warn" });
  });

  it("a window past its reset counts as 0%, normal colour, marked expired", () => {
    const past = sec(NOW) - 600;
    const overview = limitsOverview(
      {
        claude: snap("claude", [
          win("five_hour", 97, { resetsAt: past, status: "rejected" }),
          win("seven_day", 15),
        ]),
      },
      NOW,
    );
    const [five, week] = overview.engines[0].rows;
    expect(five).toMatchObject({ percent: 0, level: "normal", expired: true });
    expect(week).toMatchObject({ percent: 15, expired: false });
    expect(overview.peak).toEqual({ percent: 15, level: "normal" });
  });

  it("windows without a percent show no number but keep the engine listed", () => {
    const overview = limitsOverview({ claude: snap("claude", [win("five_hour", null)]) }, NOW);
    expect(overview.peak).toEqual({ percent: null, level: "normal" });
    expect(overview.engines).toHaveLength(1);
  });
});

describe("colour at the thresholds", () => {
  const level = (pct: number, status?: string) =>
    limitsOverview({ claude: snap("claude", [win("five_hour", pct, status ? { status } : {})]) }, NOW).peak?.level;

  it("70% turns waiting, 85% turns error", () => {
    expect(level(0)).toBe("normal");
    expect(level(69.9)).toBe("normal");
    expect(level(70)).toBe("warn");
    expect(level(84.9)).toBe("warn");
    expect(level(85)).toBe("full");
    expect(level(100)).toBe("full");
  });

  it("Claude's allowed_warning raises to waiting, rejected to error", () => {
    expect(level(5, "allowed")).toBe("normal");
    expect(level(5, "allowed_warning")).toBe("warn");
    expect(level(5, "rejected")).toBe("full");
    expect(level(90, "allowed_warning")).toBe("full");
  });

  it("worseLevel keeps the more urgent one", () => {
    expect(worseLevel("normal", "warn")).toBe("warn");
    expect(worseLevel("full", "warn")).toBe("full");
    expect(worseLevel("normal", "normal")).toBe("normal");
  });

  it("matches limitLevel per window", () => {
    expect(limitLevel(win("five_hour", 70), NOW)).toBe("warn");
  });
});

describe("reset wording past the reset", () => {
  // A stand-in for i18next's t: the key and its options, readable in asserts.
  const t = (key: string, options?: Record<string, unknown>) =>
    `${key}${options ? ` ${Object.values(options).join(" ")}` : ""}`;

  it("today: 'azzerato alle HH:MM'", () => {
    expect(formatResetTime(sec(NOW) - 60, NOW, "it", t)).toBe("usage.resetDoneAt 08:59");
  });

  it("an earlier day names the day", () => {
    const sunday = sec(new Date(2026, 11, 13, 22, 0).getTime());
    expect(formatResetTime(sunday, NOW, "it", t)).toBe("usage.resetDoneOn domenica 22:00");
  });

  it("still ahead: unchanged wording", () => {
    expect(formatResetTime(LATER, NOW, "it", t)).toBe("usage.resetsAt 10:00");
  });
});

describe("engineLeft", () => {
  const left = (windows: RateLimitWindow[], model?: string) =>
    engineLeft(limitsOverview({ claude: snap("claude", windows) }, NOW).engines[0], model);

  it("is the tightest window, amber from 20% left, red at the end", () => {
    expect(left([win("five_hour", 34), win("seven_day", 58)])).toEqual({ percent: 42, level: "normal" });
    expect(left([win("five_hour", 79)])).toEqual({ percent: 21, level: "normal" });
    expect(left([win("five_hour", 80)])).toEqual({ percent: 20, level: "low" });
    expect(left([win("five_hour", 100)])).toEqual({ percent: 0, level: "out" });
  });

  it("follows Claude's own word before the figure does", () => {
    expect(left([win("five_hour", 30, { status: "allowed_warning" })])).toEqual({ percent: 70, level: "low" });
    expect(left([win("five_hour", null, { status: "rejected" })])).toEqual({ percent: 0, level: "out" });
  });

  it("a window past its reset is full again", () => {
    expect(left([win("five_hour", 100, { status: "rejected", resetsAt: sec(NOW) - 60 })])).toEqual({
      percent: 100,
      level: "normal",
    });
  });

  it("a week reserved to one model counts only while that model is in use", () => {
    const windows = [win("five_hour", 10), win("seven_day_opus", 100)];
    expect(left(windows, "claude-sonnet-5-6").level).toBe("normal");
    expect(left(windows, "claude-opus-5-6")).toEqual({ percent: 0, level: "out" });
  });

  it("extra usage switched off is not a plan that ran out", () => {
    expect(left([win("five_hour", 10), win("overage", null, { status: "rejected" })])).toEqual({
      percent: 90,
      level: "normal",
    });
  });
});

describe("the window the panel is about", () => {
  const limits = (engine: string, windows: RateLimitWindow[]) => limitsOverview({ [engine]: snap(engine, windows) }, NOW).engines[0];

  it("is the 5 hours, else the shortest one the plan has", () => {
    expect(mainWindow(limits("claude", [win("seven_day", 58), win("five_hour", 34)]))?.window.id).toBe("five_hour");
    expect(mainWindow(limits("codex", [win("codex:codex:10080", 83), win("codex:codex:300", 12)]))?.window.id).toBe("codex:codex:300");
    expect(mainWindow(limits("claude", [win("overage", 0), win("seven_day", 58)]))?.window.id).toBe("seven_day");
    expect(mainWindow(limits("claude", [win("overage", 0)]))).toBeNull();
    expect(mainWindow(undefined)).toBeNull();
  });

  it("does not hide another window that stops the plan", () => {
    const windows = [win("five_hour", 34), win("seven_day", 85), win("seven_day_opus", 100)];
    expect(pressingWindow(limits("claude", windows), "claude-opus-5-6")?.window.id).toBe("seven_day_opus");
    expect(pressingWindow(limits("claude", windows), "claude-sonnet-5-6")?.window.id).toBe("seven_day");
    expect(pressingWindow(limits("claude", [win("five_hour", 95), win("seven_day", 20)]))).toBeNull();
    expect(pressingWindow(undefined)).toBeNull();
  });

  it("says how long to the reset only within a day", () => {
    expect(timeToReset(sec(NOW) + 144 * 60, NOW)).toBe("2 h 24 min");
    expect(timeToReset(sec(NOW) + 2 * 3600, NOW)).toBe("2 h");
    expect(timeToReset(sec(NOW) + 30, NOW)).toBe("1 min");
    expect(timeToReset(sec(NOW) - 1, NOW)).toBeNull();
    expect(timeToReset(sec(NOW) + 30 * 3600, NOW)).toBeNull();
    expect(timeToReset(null, NOW)).toBeNull();
  });
});
