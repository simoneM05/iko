// CPU time in the engine-event router and store, as `bench()` cases for
// `vitest bench` and for CodSpeed (CPU simulation in CI, #108). No IPC, React
// or frame pacing.
//
// Each case owns a store of 10 sessions × 100,000 rows, built in `setup` so it
// stays outside the measured window. Locally tinybench calls the function as
// many times as fits its time budget; under CodSpeed it runs 7 warm-up calls
// and 1 measured call. Neither runner resets state between calls, so every
// case stays representative when repeated: the history dominates and grows by
// at most two rows per call. `teardown` checks the resulting rows.
//
// CodSpeed keys its history on the file path, `describe` and `bench` names:
// renaming one starts a new series with no baseline.
import assert from "node:assert/strict";
import { bench, describe, vi } from "vitest";
import { createStore } from "zustand/vanilla";
import type { EngineEventPayload } from "@thock/ipc/events";
import type { Message } from "@thock/ipc";
import type { ChatStore } from "@thock/chat/features/chat/store";
import { handleEngineEvents, type EngineEventDeps } from "@thock/chat/features/chat/store/engine-events";
import { drainPending, EMPTY_SESSION, flushPendingStreams, runRouting } from "@thock/chat/features/chat/store/stream";

vi.mock("@thock/ipc", () => ({ ipc: {} }));
// Flushes are driven by hand: the scheduled timer or frame never fires. Only
// these are faked; tinybench times its loop with the real `performance.now()`.
vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "requestAnimationFrame", "cancelAnimationFrame"] });

const sessionCount = 10;
const historySize = 100_000;
const chunk = "字🙂";
// 9 + 8 + 8 chunks per frame: 500 chunks over 60 frames.
const frameSizes = [9, 8, 8];

// Every twentieth row is a tool. Each session gets its own array, but all of
// them share the same settled row objects.
const history = Array.from({ length: historySize }, (_, i): Message => i % 20 === 0
  ? { seq: i + 1, role: "tool", text: "Read", toolCallId: String(i), args: {}, result: "ok", ts: null }
  : { seq: i + 1, role: i % 2 ? "user" : "assistant", text: "history", ts: null });

interface Scenario {
  ids: string[];
  deps: EngineEventDeps;
  /** Prebuilt delta batches, one per entry of `frameSizes`. */
  frames: EngineEventPayload[][];
  messages: (id: string) => Message[];
}

function event(sessionId: string, kind: EngineEventPayload["kind"], data: unknown): EngineEventPayload {
  return { kind, data, engine: "codex", sessionId, runId: `run-${sessionId}`, seq: 1 };
}

function toolStart(id: string, call: number) {
  return event(id, "message", { role: "tool", text: "Read", toolCallId: `call-${call}` });
}

// Session ids are unique per case: run routing and pending streams are module
// state shared by every store in this file.
function createScenario(prefix: string): Scenario {
  const ids = Array.from({ length: sessionCount }, (_, n) => `${prefix}-${n}`);
  const store = createStore<ChatStore>(() => ({
    bySession: Object.fromEntries(ids.map(id => [
      `codex/${id}`, { ...EMPTY_SESSION, streaming: true, activeModel: "m", messages: history.slice() },
    ])),
    streamingByKey: Object.fromEntries(ids.map(id => [`codex/${id}`, true])),
    pendingPlanReviewsByKey: {}, retryingByKey: {}, models: {}, efforts: {}, openTabs: [],
    active: null, drafts: {}, archivedSessionKeys: {},
  }) as unknown as ChatStore);
  const noop = () => {};
  const deps: EngineEventDeps = {
    set: store.setState, get: store.getState, drainQueue: noop,
    markUnseenIfBackground: noop, upsertSessionMeta: noop,
  };
  for (const id of ids) runRouting.set(`run-${id}`, `codex/${id}`);
  const frames = frameSizes.map(size =>
    Array.from({ length: size }, () => ids.map(id => event(id, "delta", chunk))).flat());
  return { ids, deps, frames, messages: id => store.getState().bySession[`codex/${id}`].messages };
}

/** One bench case with its own scenario, created before the first warm-up. */
function phase(
  prefix: string,
  name: string,
  prepare: (s: Scenario) => void,
  run: (s: Scenario) => void,
  check: (s: Scenario) => void,
) {
  let scenario: Scenario | undefined;
  bench(name, () => run(scenario!), {
    setup: () => {
      if (scenario) return;
      scenario = createScenario(prefix);
      prepare(scenario);
    },
    teardown: () => check(scenario!),
  });
}

describe(`chat stream, ${sessionCount} sessions × ${historySize} rows`, () => {
  // Routing deltas into the pending buffers; nothing reaches the store.
  let buffered = 0, bufferFrame = 0;
  phase("buffer", "buffer one frame of deltas", () => {}, ({ frames, deps }) => {
    buffered += frameSizes[bufferFrame % 3];
    handleEngineEvents(frames[bufferFrame++ % 3], deps);
  }, ({ ids, messages }) => {
    for (const id of ids) {
      const pending = drainPending(`codex/${id}`);
      assert.equal(pending?.parts.map(part => part.text).join(""), chunk.repeat(buffered));
      assert.equal(messages(id).length, historySize);
    }
    buffered = 0;
  });

  // Buffering one frame (the case above, a few percent of this one) plus the
  // manual flush that appends it to the live assistant row.
  let flushFrame = 0;
  phase("flush", "buffer and flush one frame", () => {}, ({ frames, deps }) => {
    handleEngineEvents(frames[flushFrame++ % 3], deps);
    flushPendingStreams(deps.set);
  }, ({ ids, messages }) => {
    const chunks = 8 * flushFrame + Math.ceil(flushFrame / 3);
    for (const id of ids) {
      const rows = messages(id);
      assert.equal(rows.length, historySize + 1);
      assert.equal(rows[historySize - 1], history[historySize - 1]);
      assert.deepEqual(
        [rows[historySize].role, rows[historySize].live, rows[historySize].text],
        ["assistant", true, chunk.repeat(chunks)],
      );
    }
  });

  // A tool start, which also settles the one unflushed chunk before it.
  let starts = 0;
  phase("start", "tool start after an unflushed chunk", () => {}, ({ ids, deps }) => {
    const call = starts++;
    handleEngineEvents(ids.map(id => event(id, "delta", `/${id}-${call}`)), deps);
    handleEngineEvents(ids.map(id => toolStart(id, call)), deps);
  }, ({ ids, messages }) => {
    const call = starts - 1;
    for (const id of ids) {
      const rows = messages(id);
      assert.equal(rows.length, historySize + 2 * starts);
      assert.equal(rows[historySize - 1], history[historySize - 1]);
      assert.deepEqual(
        [rows.at(-2)?.role, rows.at(-2)?.text, rows.at(-2)?.live],
        ["assistant", `/${id}-${call}`, false],
      );
      assert.deepEqual([rows.at(-1)?.role, rows.at(-1)?.toolCallId], ["tool", `call-${call}`]);
    }
  });

  // The result patch for the last started tool. A new value on every call, so
  // the patch is never skipped as unchanged.
  let results = 0;
  phase("result", "tool result patch", ({ ids, deps }) => {
    handleEngineEvents(ids.map(id => event(id, "delta", `/${id}`)), deps);
    handleEngineEvents(ids.map(id => toolStart(id, 0)), deps);
  }, ({ ids, deps }) => {
    const value = results++;
    handleEngineEvents(ids.map(id => event(id, "message", {
      role: "tool", text: "Read", toolCallId: "call-0", patch: true, result: `${id}-${value}`,
    })), deps);
  }, ({ ids, messages }) => {
    for (const id of ids) {
      const rows = messages(id);
      assert.equal(rows.length, historySize + 2);
      assert.deepEqual([rows.at(-1)?.toolCallId, rows.at(-1)?.result], ["call-0", `${id}-${results - 1}`]);
    }
  });
});
