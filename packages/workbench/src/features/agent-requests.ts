import { create } from "zustand";

/**
 * What an agent needs the user's yes for, or wants to show them while they look
 * at another project. One card above the message field asks (AgentRequests.tsx),
 * whatever the engine: every request comes from Iko's own tools. A no holds
 * until Iko closes, or an agent could insist.
 */
export type Wanted =
  /** The user turned reading, or using, pages off. */
  | { kind: "switch"; uses: boolean }
  | { kind: "site"; site: string; uses: boolean }
  /** One file outside the projects: to open it, or to put it on claude.ai. */
  | { kind: "file"; path: string; publish: boolean }
  /** Something of a project that is not on screen. */
  | { kind: "show"; what: "file" | "panel" | "page"; name: string };

export interface AgentRequest {
  id: string;
  project: string;
  wanted: Wanted;
}

export type Said = "allowed" | "denied" | "later";

interface Acts {
  /** Does what was asked for; the card stays, with the reason, if it fails. */
  yes: () => unknown;
  no?: () => unknown;
}

interface Pending extends Acts {
  waiting: Set<(said: Said) => void>;
  /** Told of a yes that came when nobody waited any more. */
  late: Map<string, () => void>;
}

interface RequestsStore {
  open: AgentRequest[];
  refused: Record<string, true>;
}

export const useAgentRequests = create<RequestsStore>(() => ({ open: [], refused: {} }));

const pending = new Map<string, Pending>();

const idOf = (project: string, wanted: Wanted) => JSON.stringify([wanted.kind === "switch" ? "" : project, ...Object.values(wanted)]);

/** The request, open or opened now; null after a no. */
export function raise(project: string, wanted: Wanted, acts: Acts): string | null {
  const id = idOf(project, wanted);
  if (useAgentRequests.getState().refused[id]) return null;
  if (!pending.has(id)) {
    pending.set(id, { ...acts, waiting: new Set(), late: new Map() });
    useAgentRequests.setState((s) => ({ open: [...s.open, { id, project, wanted }] }));
  }
  return id;
}

/** "later" when the user does not answer within `ms`. */
export function waitForAnswer(id: string, ms: number): Promise<Said> {
  const request = pending.get(id);
  if (!request) return Promise.resolve(useAgentRequests.getState().refused[id] ? "denied" : "later");
  return new Promise((resolve) => {
    const end = (said: Said) => {
      clearTimeout(timer);
      request.waiting.delete(end);
      resolve(said);
    };
    const timer = setTimeout(end, Math.max(0, ms), "later");
    request.waiting.add(end);
  });
}

/** `tell` runs once if a yes still comes; one for each `who`. */
export function whenAllowedLater(id: string, who: string, tell: () => void): void {
  pending.get(id)?.late.set(who, tell);
}

/** Answered: here, or where the same question also shows. Null: no longer asked. */
export function settle(id: string, allowed: boolean | null): void {
  const request = pending.get(id);
  if (!request) return;
  pending.delete(id);
  useAgentRequests.setState((s) => {
    // What was said of a site is in `readers.ts`, where it can be changed.
    const keep = allowed === false && s.open.some((each) => each.id === id && each.wanted.kind !== "site");
    return { open: s.open.filter((each) => each.id !== id), refused: keep ? { ...s.refused, [id]: true } : s.refused };
  });
  const heard = request.waiting.size > 0;
  for (const end of request.waiting) end(allowed === null ? "later" : allowed ? "allowed" : "denied");
  if (allowed && !heard) for (const tell of request.late.values()) tell();
}

/** The user's click. Throws what went wrong, with the question still open. */
export async function answerRequest(id: string, allowed: boolean): Promise<void> {
  const request = pending.get(id);
  if (!request) return;
  await (allowed ? request.yes() : request.no?.());
  settle(id, allowed);
}

/** Test helper. */
export function resetAgentRequests(): void {
  pending.clear();
  useAgentRequests.setState({ open: [], refused: {} });
}
