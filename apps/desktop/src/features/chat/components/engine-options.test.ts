import { describe, expect, it } from "vitest";
import { filterEngineOptions, lockEngineOptions, orderEngineOptions } from "@thock/chat/features/chat/components/engine-options";
import type { EngineInfo } from "@thock/ipc";

function engine(id: string, over: Partial<EngineInfo> = {}): EngineInfo {
  return { id, enabled: true, available: true, ...over } as EngineInfo;
}

const t = (key: string) => key;

describe("filterEngineOptions", () => {
  it("drops disabled engines entirely", () => {
    const out = filterEngineOptions(
      [engine("omp"), engine("claude", { enabled: false })],
      t,
    );
    expect(out.map((o) => o.id)).toEqual(["omp"]);
  });

  it("drops engines the local binary probe marks uninstalled", () => {
    const out = filterEngineOptions(
      [engine("omp", { available: false }), engine("claude")],
      t,
    );
    expect(out.map((o) => o.id)).toEqual(["claude"]);
  });
});

describe("orderEngineOptions", () => {
  const options = (ids: string[]) =>
    filterEngineOptions(ids.map((id) => engine(id)), t);

  it("follows the settings rail drag order, keyed cli:<id>", () => {
    const out = orderEngineOptions(options(["claude", "omp", "kimi"]), [
      "cli:kimi",
      "cli:claude",
    ]);
    expect(out.map((o) => o.id)).toEqual(["kimi", "claude", "omp"]);
  });

  it("keeps registry order when no preference is stored", () => {
    const out = orderEngineOptions(options(["omp", "claude"]), []);
    expect(out.map((o) => o.id)).toEqual(["omp", "claude"]);
  });
});

describe("lockEngineOptions", () => {
  const options = filterEngineOptions([engine("claude"), engine("codex")], t);

  it("a new conversation can start with any engine", () => {
    expect(lockEngineOptions(options, undefined, t)).toBe(options);
  });

  it("a started one keeps its engine and says why the others are off", () => {
    const say = (key: string, values?: Record<string, string>) => `${key}:${values?.name}`;
    const out = lockEngineOptions(options, "claude", say);
    expect(out.map((o) => [o.id, o.disabled])).toEqual([["claude", false], ["codex", true]]);
    expect(out[1].disabledReason).toBe("chat.engineLocked:Claude Code");
  });
});
