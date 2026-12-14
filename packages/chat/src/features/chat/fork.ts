/**
 * Availability check for the session fork entry.
 *
 * There is **only one** engine allowlist here (`FORK_ENGINES`); the authority is
 * the backend **capability table** `FORK_SUPPORT` in
 * `src-tauri/src/engine/fork/mod.rs` (`&[CLAUDE_FORK, CODEX_FORK, DSH_FORK]`,
 * looked up by `fork_support()`). When adding an engine both must change
 * together. A test in `fork.test.ts` reads the backend source and compares the
 * two lists, so a missed update goes red.
 *
 * Why the frontend also guards: a **remote session** has no local `sessions`
 * row (that backend table has no `remote` column at all), so clicking would
 * only fail deeper down with an error that doesn't match the real cause. Greying
 * out remote sessions is therefore this module's job (based on the catalog
 * meta's `remote` in the store). Note the backend has **no** `remote` guard:
 * that path is unreachable by construction (remote sessions write no
 * `sessions` row).
 *
 * If the backend later turns fork support into a per-engine capability bit,
 * this must follow. Writing both sides separately is bound to drift: an engine
 * missing from the backend capability table would still show the entry here.
 */

/** Why the fork entry is unavailable; `null` = available. Visibility is
 *  separate (see MessageTimeline's `ForkButton`): anything that can be an
 *  anchor gets the entry; unavailable only greys it out, never hides it. */
export type ForkUnavailable = "remote" | "engine" | "image-only" | "live" | "busy";

export const FORK_ENGINES: readonly string[] = ["claude", "codex", "dsh"];

export function engineSupportsFork(engine: string): boolean {
  return FORK_ENGINES.includes(engine);
}

/**
 * Pick "the one thing the user most needs to know first" as the disabled reason.
 *
 * Remote sessions come before the engine: session sources like WSL have no
 * local transcript, and a fork must write local files and query the local
 * `sessions` table, so the backend always refuses; saying "engine not
 * supported" would point people the wrong way. `image-only` comes after the
 * session-level blockers and before the in-progress states: it says **the
 * message the user just clicked** cannot be an anchor, which is more specific
 * and more lasting than "this turn is still running". Busy comes before
 * streaming: the waiting state (`cursor-wait`) is more specific than "this turn
 * is still running".
 */
export function forkUnavailableReason(input: {
  engine: string;
  /** `SessionMeta.remote` from the session catalog (plugin session source,
   *  e.g. a CLI inside a WSL distro). */
  remote: boolean;
  /** This turn has only images, no text: it can be located, but there is no
   *  text excerpt to use as an anchor. */
  imageOnly?: boolean;
  /** This turn is still streaming: the fork point is not final yet. */
  live: boolean;
  /** This fork is still in flight (the store's re-entrancy flag). */
  pending: boolean;
}): ForkUnavailable | null {
  if (input.remote) return "remote";
  if (!engineSupportsFork(input.engine)) return "engine";
  if (input.imageOnly) return "image-only";
  if (input.pending) return "busy";
  if (input.live) return "live";
  return null;
}