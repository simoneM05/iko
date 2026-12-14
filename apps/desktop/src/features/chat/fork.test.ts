import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { FORK_ENGINES, engineSupportsFork, forkUnavailableReason } from "./fork";

/** Availability of the fork entry point: the engine allow-list must match the
 *  set `fork_session` allows on the backend, and the reason picked is "the one
 *  thing the user most needs to know first". */
describe("fork availability", () => {
  const base = { engine: "claude", remote: false, live: false, pending: false };

  it("is available for every engine the backend can fork, at rest", () => {
    // List every engine instead of picking two: miss any one and that engine's
    // fork entry stays greyed out forever, while the other tests **stay green**
    // (behaviour tests only cover the engines listed).
    for (const engine of ["claude", "codex", "dsh"]) {
      expect(engineSupportsFork(engine), engine).toBe(true);
      expect(forkUnavailableReason({ ...base, engine }), engine).toBeNull();
    }
  });

  it("keeps FORK_ENGINES in step with the backend capability table", () => {
    // The backend is the authority: every row of its capability table has an
    // `engine: "<id>",`. The frontend list is a **mirror**; missing one silently
    // drops an engine's entry point, so this reads the backend source directly
    // and compares. Otherwise the list relies on someone remembering to update
    // it, and it is exactly the easiest place to miss.
    // The authority is the capability table in the backend's `engine/fork/mod.rs`
    // (the three `FORK_SUPPORT` rows) plus `DSH_FORK` in `fork_dsh.rs`. **Read
    // only these two files**: `fork/` also holds tests and other submodules whose
    // fixtures also contain `engine: "..."`; scanning the whole directory would
    // count them as backend engines.
    const sources = [
      "../../../../../crates/thock-fork/src/lib.rs",
      "../../../../../crates/thock-fork/src/fork_dsh.rs",
    ]
      .map((relative) => readFileSync(new URL(relative, import.meta.url), "utf8"))
      .join("\n");
    const declared = [...sources.matchAll(/^\s{4}engine:\s*"([a-z]+)",$/gm)].map(
      (match) => match[1],
    );
    expect(declared.length).toBeGreaterThanOrEqual(3);
    expect([...new Set(declared)].sort()).toEqual([...FORK_ENGINES].sort());
  });

  it("reports remote ahead of everything else", () => {
    // A remote session can only report remote even when its engine is on the
    // allow-list: there is no local transcript to write, and saying "engine not
    // supported" would point the user the wrong way.
    expect(forkUnavailableReason({ ...base, remote: true })).toBe("remote");
    expect(
      forkUnavailableReason({
        engine: "kimi",
        remote: true,
        live: true,
        pending: true,
      }),
    ).toBe("remote");
  });

  it("reports an engine outside the backend allow-list", () => {
    expect(forkUnavailableReason({ ...base, engine: "kimi" })).toBe("engine");
    expect(forkUnavailableReason({ ...base, engine: "" })).toBe("engine");
  });

  it("reports an image-only turn, after the session-level blockers", () => {
    // Image-only turn: it can be located but has no text excerpt to anchor on.
    // It is more lasting than "this turn is still running" and closer to the
    // message the user just clicked, so it ranks after session-level blockers
    // and before the in-progress states.
    expect(forkUnavailableReason({ ...base, imageOnly: true })).toBe("image-only");
    expect(forkUnavailableReason({ ...base, imageOnly: true, live: true })).toBe(
      "image-only",
    );
    expect(forkUnavailableReason({ ...base, imageOnly: true, pending: true })).toBe(
      "image-only",
    );
    // Session-level blockers still win: when remote / engine unsupported, saying
    // "this turn only has images" would point the wrong way.
    expect(forkUnavailableReason({ ...base, imageOnly: true, remote: true })).toBe(
      "remote",
    );
    expect(
      forkUnavailableReason({ ...base, imageOnly: true, engine: "kimi" }),
    ).toBe("engine");
    // A turn with text must not land on this reason.
    expect(forkUnavailableReason({ ...base, imageOnly: false })).toBeNull();
  });

  it("reports an in-flight fork as busy, ahead of a live turn", () => {
    expect(forkUnavailableReason({ ...base, pending: true })).toBe("busy");
    expect(forkUnavailableReason({ ...base, pending: true, live: true })).toBe(
      "busy",
    );
    expect(forkUnavailableReason({ ...base, live: true })).toBe("live");
  });
});