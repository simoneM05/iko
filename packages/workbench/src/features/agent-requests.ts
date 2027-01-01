import { create } from "zustand";

/**
 * What an agent needs the user's yes for, or wants to show them while they look
 * at another project. One card above the message field asks (AgentRequests.tsx),
 * whatever the engine: every request comes from Kitsubi's own tools. A no holds
 * until the user writes in that project again, or an agent could insist.
 */
export type Switch = "read" | "use";

export type Wanted =
  /** The user turned reading, or using, pages off: what is off of what it takes. */
  | { kind: "switch"; off: Switch | "both" }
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

/** "dropped": nothing to answer any more, the user changed something meanwhile. */
export type Said = "allowed" | "denied" | "later" | "dropped";

interface Acts {
  /** Does what was asked for; the card stays, with the reason, if it fails. */
  yes: () => unknown;
  /** A yes for good, where there is one. */
  always?: () => unknown;
  no?: () => unknown;
}

interface Pending extends Acts {
  wanted: Wanted;
  /** The projects whose agents asked: a no is for all of them. */
  projects: Set<string>;
  /** Each call that waits, with the chat it comes from, where that is known. */
  waiting: Map<(said: Said) => void, string | null>;
  /** Told of a yes that came when their chat did not wait any more. */
  late: Map<string, () => void>;
  /** The user's yes is being done. */
  busy?: boolean;
}

interface RequestsStore {
  open: AgentRequest[];
  /** The user's no, by project. */
  refused: Record<string, readonly string[]>;
}

export const useAgentRequests = create<RequestsStore>(() => ({ open: [], refused: {} }));

const pending = new Map<string, Pending>();

/** A switch and a file are the same whichever project asks. */
const idOf = (project: string, wanted: Wanted) =>
  JSON.stringify([wanted.kind === "switch" || wanted.kind === "file" ? "" : project, ...Object.values(wanted)]);

const switchesOf = (wanted: Wanted): readonly Switch[] => (wanted.kind !== "switch" ? [] : wanted.off === "both" ? ["read", "use"] : [wanted.off]);
/** What a no is remembered by: one switch refused is not asked again with the other. */
const refusals = (id: string, wanted: Wanted) => (wanted.kind === "switch" ? switchesOf(wanted) : [id]);

/** The request, open or opened now; null after a no. */
export function raise(project: string, wanted: Wanted, acts: Acts): string | null {
  const id = idOf(project, wanted);
  const refused = useAgentRequests.getState().refused[project] ?? [];
  if (refusals(id, wanted).some((each) => refused.includes(each))) return null;
  const already = pending.get(id);
  if (already) {
    already.projects.add(project);
    return id;
  }
  // One offer for each project: the last thing its agents want to show.
  if (wanted.kind === "show") dropOffers(project);
  pending.set(id, { ...acts, wanted, projects: new Set([project]), waiting: new Map(), late: new Map() });
  useAgentRequests.setState((s) => ({ open: [...s.open, { id, project, wanted }] }));
  return id;
}

/** "later" when the user does not answer within `ms`. `who` is the chat that asks. */
export function waitForAnswer(id: string, ms: number, who: string | null = null): Promise<Said> {
  const request = pending.get(id);
  if (!request) return Promise.resolve("dropped");
  return new Promise((resolve) => {
    const end = (said: Said) => {
      clearTimeout(timer);
      request.waiting.delete(end);
      resolve(said);
    };
    const timer = setTimeout(end, Math.max(0, ms), "later");
    request.waiting.set(end, who);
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
  const { wanted, projects, waiting, late } = request;
  useAgentRequests.setState((s) => {
    const refused = { ...s.refused };
    // What was said of a site is in `readers.ts`, where it can be changed.
    if (allowed === false && wanted.kind !== "site") {
      for (const project of projects) refused[project] = [...(refused[project] ?? []), ...refusals(id, wanted)];
    }
    return { open: s.open.filter((each) => each.id !== id), refused };
  });
  const heard = new Set(waiting.values());
  for (const end of [...waiting.keys()]) end(allowed === null ? "dropped" : allowed ? "allowed" : "denied");
  if (!allowed) return;
  for (const [who, tell] of late) if (!heard.has(who)) tell();
}

/** The user's click. Throws what went wrong, with the question still open. */
export async function answerRequest(id: string, said: boolean | "always"): Promise<void> {
  const allowed = said !== false;
  const request = pending.get(id);
  if (!request) return;
  request.busy = true;
  try {
    await (said === "always" && request.always ? request.always() : allowed ? request.yes() : request.no?.());
  } finally {
    request.busy = false;
  }
  settle(id, allowed);
  if (allowed || request.wanted.kind !== "switch") return;
  // The other question about a switch just refused.
  const no = switchesOf(request.wanted);
  settleWhere((wanted) => (switchesOf(wanted).some((each) => no.includes(each)) ? false : undefined));
}

/** Settles the open requests `said` has an answer for. */
function settleWhere(said: (wanted: Wanted, project: string) => boolean | null | undefined): void {
  for (const { id, project, wanted } of useAgentRequests.getState().open) {
    const answer = pending.get(id)?.busy ? undefined : said(wanted, project);
    if (answer !== undefined) settle(id, answer);
  }
}

/** The switches as the user left them in the settings; no tool at all without `app`. */
export function switchesAre(on: { app: boolean } & Record<Switch, boolean>): void {
  settleWhere((wanted) => {
    if (!on.app) return null;
    return wanted.kind === "switch" && switchesOf(wanted).every((each) => on[each]) ? true : undefined;
  });
}

/** The user is in that project, or something newer is there to see. */
export function dropOffers(project: string): void {
  settleWhere((wanted, of) => (wanted.kind === "show" && of === project ? null : undefined));
}

/** The user wrote in that project: what they refused can be asked again. */
export function forgetRefusals(project: string): void {
  if (!useAgentRequests.getState().refused[project]) return;
  useAgentRequests.setState((s) => {
    const { [project]: _, ...refused } = s.refused;
    return { refused };
  });
}

/** Test helper. */
export function resetAgentRequests(): void {
  pending.clear();
  useAgentRequests.setState({ open: [], refused: {} });
}
