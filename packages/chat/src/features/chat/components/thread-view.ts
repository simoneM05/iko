import type { TimelineRow } from "./timeline-rows";
import { processFacts, type ToolKind } from "./tool-line.ts";
import { arrivalOpensTurn } from "../arrivals.ts";
import type { PlacedPage } from "../artifact-panel/page-places";

/**
 * What the timeline shows, on top of the rows it has.
 *
 * A turn that used tools reads as a thread: the question, one line that says
 * how the work went, the steps, then the answer. The rows stay as they are
 * (search, anchors, forks and caches count on their indexes); this list says
 * which of them are on screen, in which place, and adds the two lines that are
 * not messages: the head of a thread and "N steps before".
 */
export interface ThreadTurn {
  /** Seq of the row that opens the turn, or 0 when the history starts mid-turn. */
  key: number;
  steps: number;
  tools: number;
  agents: number;
  live: boolean;
  /** Index of the last row of the reply, whose message has the times. */
  lastRow: number;
}

export interface StepPlace {
  /** Icon of the row that opens a step; the other rows of the step have none. */
  icon: ToolKind | null;
  failed: boolean;
  /** The step in progress. */
  current: boolean;
  /** Where the line that joins the steps starts. */
  first: boolean;
  /** Part of the last step: the line ends at its icon, with nothing to join. */
  last: boolean;
  /** The row belongs to the sentence above it. */
  joined: boolean;
  /** The next row belongs to this one. */
  joins: boolean;
}

export type DisplayRow =
  | { kind: "row"; index: number; step: StepPlace | null }
  | { kind: "head"; turn: ThreadTurn; folded: boolean }
  | { kind: "earlier"; turnKey: number; hidden: number; open: boolean }
  /** A page made in the turn, after the last row of its answer. */
  | { kind: "page"; page: PlacedPage };

export interface ThreadView {
  rows: DisplayRow[];
  /** Row index → place on screen; a hidden row points at the line that holds it. */
  places: number[];
  /** Key of the thread a row belongs to, for unfolding it. */
  turnOf: (number | null)[];
  /** First row of the text that closes the last turn: the reply being read. */
  answer: number | null;
  /** The turn in progress is using tools: a text that arrives may be a step. */
  working: boolean;
}

export interface ThreadOptions {
  streaming: boolean;
  /** Settings › "Fold the reasoning when it ends". */
  autoFold: boolean;
  /** What the reader opened or closed by hand, by turn. */
  folds: ReadonlyMap<number, boolean>;
  /** Turns whose older steps the reader asked to see. */
  opened: ReadonlySet<number>;
  /** The reader follows the tail: only then older steps may leave the screen. */
  following: boolean;
}

const VISIBLE_STEPS = 3;
/** A step says what it is about to do in a sentence or two. Longer text is
 *  content, and stays on screen when the steps around it fold. */
const STEP_TEXT = 500;

const isUser = (row: TimelineRow) => row.kind === "msg" && row.message.role === "user";
const isText = (row: TimelineRow) => row.kind === "msg" && row.message.role === "assistant";

/** The row opens a turn: a question, a compaction, or something that came in
 *  when the answer was over. */
export function opensTurn(rows: readonly TimelineRow[], index: number): boolean {
  if (isUser(rows[index]) || rows[index].kind === "curtain") return true;
  return arrivalOpensTurn((at) => {
    const row = rows[at];
    return row?.kind === "msg" ? row.message.role : undefined;
  }, index);
}

/** Seq of the row that opens the last turn: the key of its thread. */
export function lastTurnKey(rows: readonly TimelineRow[]): number | null {
  for (let i = rows.length - 1; i >= 0; i--) {
    const row = rows[i];
    if (row.kind !== "process" && opensTurn(rows, i)) return row.kind === "curtain" ? row.seq : row.message.seq;
  }
  return null;
}
/** The first sentence after a message written while the work went on: what that
 *  message got as an answer. -1 for any other question. */
function replyMidWork(rows: readonly TimelineRow[], start: number, end: number): number {
  // Work right above the question, with no answer in between.
  if (start < 2 || !isUser(rows[start - 1]) || rows[start - 2].kind !== "process") return -1;
  for (let i = start; i <= end; i++) if (isText(rows[i])) return i;
  return -1;
}
/** Cards (permission, question, plan) and long text never fold. */
const staysVisible = (row: TimelineRow) =>
  row.kind === "msg" && (row.message.role !== "assistant" || row.message.text.length > STEP_TEXT);

type Step = { start: number; end: number; worked: boolean };

function stepsOf(rows: TimelineRow[], start: number, end: number): Step[] {
  const steps: Step[] = [];
  for (let i = start; i <= end; i++) {
    const row = rows[i];
    const last = steps.at(-1);
    const process = row.kind === "process";
    if (!last || (last.worked && (process || isText(row)))) {
      steps.push({ start: i, end: i, worked: process });
    } else {
      last.end = i;
      last.worked ||= process;
    }
  }
  return steps;
}

function sameStep(a: StepPlace | null, b: StepPlace | null): boolean {
  if (a === b) return true;
  return Boolean(a && b) && a!.icon === b!.icon && a!.failed === b!.failed && a!.current === b!.current
    && a!.first === b!.first && a!.last === b!.last && a!.joined === b!.joined && a!.joins === b!.joins;
}

function sameRow(a: DisplayRow, b: DisplayRow): boolean {
  if (a.kind === "row" && b.kind === "row") return a.index === b.index && sameStep(a.step, b.step);
  if (a.kind === "head" && b.kind === "head") {
    return a.folded === b.folded && a.turn.key === b.turn.key && a.turn.steps === b.turn.steps
      && a.turn.tools === b.turn.tools && a.turn.agents === b.turn.agents
      && a.turn.live === b.turn.live && a.turn.lastRow === b.turn.lastRow;
  }
  return a.kind === "earlier" && b.kind === "earlier"
    && a.turnKey === b.turnKey && a.hidden === b.hidden && a.open === b.open;
}

/** One view per timeline. Entries that did not change keep their identity, and
 *  the whole view does when none did: the virtual list measures by it. */
export function createThreadViewBuilder() {
  let previous: ThreadView | undefined;
  /** Older steps already hidden, per live turn: while the reader is away from
   *  the tail no more of them go, or the text would move under their eyes. */
  const hiddenSteps = new Map<number, number>();

  return (rows: TimelineRow[], options: ThreadOptions): ThreadView => {
    const out: DisplayRow[] = [];
    const places: number[] = [];
    const turnOf: (number | null)[] = [];
    const show = (index: number, step: StepPlace | null) => {
      places[index] = out.length;
      out.push({ kind: "row", index, step });
    };

    let answer: number | null = null;
    let working = false;
    let i = 0;
    while (i < rows.length) {
      if (opensTurn(rows, i)) {
        turnOf[i] = null;
        show(i, null);
        i++;
        if (i >= rows.length || opensTurn(rows, i)) continue;
      }
      const start = i;
      let end = start;
      while (end + 1 < rows.length && !opensTurn(rows, end + 1)) end++;
      i = end + 1;
      const before = rows[start - 1];
      const key = !before || before.kind === "process" ? 0 : before.kind === "curtain" ? before.seq : before.message.seq;
      const live = options.streaming && end === rows.length - 1;

      let threadEnd = -1;
      const turn: ThreadTurn = { key, steps: 0, tools: 0, agents: 0, live, lastRow: end };
      for (let j = start; j <= end; j++) {
        const row = rows[j];
        if (row.kind !== "process") continue;
        threadEnd = j;
        const facts = processFacts(row);
        turn.tools += facts.tools;
        turn.agents += facts.agents;
      }
      const hasText = threadEnd < end && rows.slice(threadEnd + 1, end + 1).some(isText);
      if (end === rows.length - 1 && hasText) answer = threadEnd + 1;
      // Thinking alone is not work to go through: it stays the one line it is.
      if (turn.tools + turn.agents === 0) {
        for (let j = start; j <= end; j++) {
          turnOf[j] = null;
          show(j, null);
        }
        continue;
      }

      const steps = stepsOf(rows, start, threadEnd);
      turn.steps = steps.length;
      working = live;
      const folded = options.folds.get(key) ?? (!live && options.autoFold && hasText);
      const head = out.length;
      out.push({ kind: "head", turn, folded });

      let hidden = 0;
      if (live && options.autoFold) {
        const gone = hiddenSteps.get(key) ?? 0;
        hidden = options.following ? Math.max(gone, steps.length - VISIBLE_STEPS) : gone;
        if (hidden > 0) hiddenSteps.set(key, hidden);
      }
      const earlierOpen = options.opened.has(key);
      const earlier = out.length;
      if (hidden > 0 && !folded) out.push({ kind: "earlier", turnKey: key, hidden, open: earlierOpen });

      const firstShown = earlierOpen ? 0 : hidden;
      const reply = replyMidWork(rows, start, threadEnd);
      steps.forEach((step, n) => {
        const process = rows.slice(step.start, step.end + 1).find((row) => row.kind === "process");
        const facts = process ? processFacts(process) : null;
        for (let j = step.start; j <= step.end; j++) {
          turnOf[j] = key;
          if ((folded || n < firstShown) && j !== reply && !staysVisible(rows[j])) {
            places[j] = folded ? head : earlier;
            continue;
          }
          show(j, folded ? null : {
            icon: j === step.start ? facts?.kind ?? "other" : null,
            failed: j === step.start && Boolean(facts?.failed),
            current: live && !hasText && n === steps.length - 1,
            first: n === firstShown && j === step.start,
            last: n === steps.length - 1,
            joined: j > step.start,
            joins: j < step.end,
          });
        }
      });
      for (let j = threadEnd + 1; j <= end; j++) {
        turnOf[j] = null;
        show(j, null);
      }
    }

    const old = previous;
    if (old) {
      for (let k = 0; k < out.length; k++) {
        if (old.rows[k] && sameRow(old.rows[k], out[k])) out[k] = old.rows[k];
      }
      const same = old.rows.length === out.length && out.every((row, k) => row === old.rows[k])
        && old.places.length === places.length && places.every((place, k) => place === old.places[k])
        && old.answer === answer && old.working === working;
      if (same) return old;
    }
    previous = { rows: out, places, turnOf, answer, working };
    return previous;
  };
}

/** The view with the pages at the end of the answers that hold them. */
export function withPages(view: ThreadView, rows: TimelineRow[], placed: readonly PlacedPage[]): ThreadView {
  if (placed.length === 0) return view;
  const out: DisplayRow[] = [];
  const moved: number[] = [];
  const left = new Set(placed);
  let turn: number | null = null;
  const put = (belongs: (page: PlacedPage) => boolean) => {
    for (const page of left) {
      if (!belongs(page)) continue;
      out.push({ kind: "page", page });
      left.delete(page);
    }
  };
  view.rows.forEach((entry, place) => {
    const row = entry.kind === "row" ? rows[entry.index] : undefined;
    if (row && (isUser(row) || row.kind === "curtain")) {
      const ended = turn;
      if (ended !== null) put((page) => page.turn === ended);
      if (row.kind === "msg") turn = row.message.seq;
    }
    moved[place] = out.length;
    out.push(entry);
  });
  put((page) => page.turn === turn || page.live);
  return { ...view, rows: out, places: view.places.map((place) => moved[place]) };
}
