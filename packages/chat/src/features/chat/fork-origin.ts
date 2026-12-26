import { readStoredJson, writeStored } from "@thock/ipc/storage";
import type { ActiveSession } from "./store/persistence";

/** Where a forked chat comes from and after which message it goes its own way:
 *  the transcript of a fork is a copy, nothing in it says so. */
export interface ForkOrigin {
  engine: string;
  sessionId: string;
  workspacePath: string;
  /** Seq of the last message it took from the original. */
  lastSeq: number;
}

const KEY = "thock.fork-origins:v1";
const MAX = 200;

const isRecord = (value: unknown): value is Record<string, ForkOrigin> =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value);

const readAll = () => readStoredJson(KEY, (value) => isRecord(value) ? value : null) ?? {};

export function rememberFork(sessionId: string, origin: ForkOrigin): void {
  const entries = Object.entries({ ...readAll(), [sessionId]: origin });
  writeStored(KEY, JSON.stringify(Object.fromEntries(entries.slice(-MAX))));
}

export function forkOrigin(session: ActiveSession | null): ForkOrigin | null {
  const origin = session?.sessionId ? readAll()[session.sessionId] : undefined;
  return origin && typeof origin.lastSeq === "number" ? origin : null;
}
