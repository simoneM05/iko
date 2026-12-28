import { describe, expect, it } from "vitest";
import type { Message } from "@thock/ipc";
import { buildRows } from "@thock/chat/features/chat/components/timeline-rows";
import { ARRIVAL_ROLE } from "@thock/chat/features/chat/arrivals";
import { createThreadViewBuilder, lastTurnKey, type ThreadOptions, type ThreadView } from "@thock/chat/features/chat/components/thread-view";

const OPTIONS: ThreadOptions = { streaming: false, autoFold: true, folds: new Map(), opened: new Set(), following: true };

let seq = 0;
const msg = (role: string, text: string, extra: Partial<Message> = {}): Message => ({ seq: ++seq, role, text, ts: null, ...extra });
/** "I look at X" + one command: one step. */
const step = (n: number) => [msg("assistant", `Step ${n}`), msg("tool", "Bash", { args: { command: `run ${n}` } })];
const steps = (count: number) => Array.from({ length: count }, (_, n) => step(n + 1)).flat();

function shown(view: ThreadView, rows: ReturnType<typeof buildRows>): string[] {
  return view.rows.map((entry) => {
    if (entry.kind === "head") return entry.folded ? "head-closed" : "head";
    if (entry.kind === "earlier") return `earlier ${entry.hidden}`;
    if (entry.kind === "page") return "page";
    const row = rows[entry.index];
    return row.kind === "msg" ? row.message.text : row.kind;
  });
}

function view(messages: Message[], options: Partial<ThreadOptions> = {}, build = createThreadViewBuilder()) {
  const rows = buildRows(messages);
  const result = build(rows, { ...OPTIONS, ...options });
  return { rows, result, shown: shown(result, rows) };
}

describe("thread view", () => {
  it("leaves a chat without tools as it is", () => {
    const talk = view([msg("user", "Hi"), msg("thinking", "Hm"), msg("assistant", "Hello")]);
    expect(talk.shown).toEqual(["Hi", "process", "Hello"]);
    expect(talk.result.places).toEqual([0, 1, 2]);
  });

  it("folds the steps of a finished turn and keeps question and answer", () => {
    const messages = [msg("user", "Fix it"), ...steps(2), msg("assistant", "Fixed")];
    expect(view(messages).shown).toEqual(["Fix it", "head-closed", "Fixed"]);
    expect(view(messages, { autoFold: false }).shown).toEqual(["Fix it", "head", "Step 1", "process", "Step 2", "process", "Fixed"]);
    expect(view(messages, { folds: new Map([[messages[0].seq, false]]) }).shown).toHaveLength(7);
  });

  it("does not hide everything when a turn ends without an answer", () => {
    expect(view([msg("user", "Fix it"), ...steps(1)]).shown).toEqual(["Fix it", "head", "Step 1", "process"]);
  });

  it("never folds cards or long text", () => {
    const long = "A real explanation. ".repeat(40);
    const messages = [msg("user", "Go"), msg("assistant", long), ...steps(1), msg("question", "Which one?"), ...steps(1), msg("assistant", "Done")];
    const { shown: texts } = view(messages);
    expect(texts).toContain(long);
    expect(texts).toContain("Which one?");
    expect(texts).not.toContain("Step 1");
  });

  it("keeps on screen the answer to a message written during the work", () => {
    const asked = [msg("user", "Go"), ...steps(2), msg("user", "How long?")];
    const messages = [...asked, msg("assistant", "8 minutes"), msg("tool", "Bash", { args: { command: "ls" } }), ...steps(4)];
    // At work: not among the "steps before".
    expect(view(messages, { streaming: true }).shown.slice(6, 11)).toEqual(["How long?", "head", "earlier 2", "8 minutes", "Step 2"]);
    // Over: not folded with the steps.
    expect(view([...messages, msg("assistant", "Done")]).shown.slice(-4)).toEqual(["How long?", "head-closed", "8 minutes", "Done"]);
    // A question asked when the answer was there keeps its steps folded.
    const next = [msg("user", "Go"), ...steps(1), msg("assistant", "Done"), msg("user", "And now?"), ...steps(1), msg("assistant", "Yes")];
    expect(view(next).shown).toEqual(["Go", "head-closed", "Done", "And now?", "head-closed", "Yes"]);
  });

  it("keeps in its place what came in while the work went on", () => {
    const messages = [msg("user", "Go"), ...steps(2), msg(ARRIVAL_ROLE, "From another chat"), ...steps(1), msg("assistant", "Done")];
    expect(view(messages).shown).toEqual(["Go", "head-closed", "From another chat", "Done"]);
    expect(lastTurnKey(buildRows(messages))).toBe(messages[0].seq);
  });

  it("starts a new turn with what came in after the answer", () => {
    const first = [msg("user", "Go"), ...steps(2), msg("assistant", "I wait for it")];
    const end = msg(ARRIVAL_ROLE, "The agent is done");
    const messages = [...first, end, msg(ARRIVAL_ROLE, "And so is the other"), ...steps(2), msg("assistant", "All done")];
    const { result, shown: texts } = view(messages);
    expect(texts).toEqual(["Go", "head-closed", "I wait for it", "The agent is done", "And so is the other", "head-closed", "All done"]);
    // One answer has the buttons: the last one.
    expect(result.answer === null ? null : buildRows(messages)[result.answer]).toMatchObject({ message: { text: "All done" } });
    expect(lastTurnKey(buildRows(messages))).toBe(messages.at(-6)!.seq);
  });

  it("shows the last three steps of the work in progress", () => {
    const messages = [msg("user", "Go"), ...steps(5)];
    const live = view(messages, { streaming: true });
    expect(live.shown).toEqual(["Go", "head", "earlier 2", "Step 3", "process", "Step 4", "process", "Step 5", "process"]);
    expect(view(messages, { streaming: true, opened: new Set([messages[0].seq]) }).shown).toHaveLength(13);
    expect(live.result.rows.flatMap((row) => row.kind === "row" && row.step?.current ? [row.index] : [])).toEqual([9, 10]);
  });

  it("takes no step away from a reader who left the tail", () => {
    const build = createThreadViewBuilder();
    const messages = [msg("user", "Go"), ...steps(4)];
    expect(view(messages, { streaming: true }, build).shown[2]).toBe("earlier 1");
    messages.push(...steps(3));
    expect(view(messages, { streaming: true, following: false }, build).shown[2]).toBe("earlier 1");
    expect(view(messages, { streaming: true }, build).shown[2]).toBe("earlier 4");
  });

  it("points a hidden row at the line that holds it", () => {
    const { result, rows } = view([msg("user", "Go"), ...steps(2), msg("assistant", "Done"), msg("user", "Thanks")]);
    expect(result.places).toHaveLength(rows.length);
    expect(result.places).toEqual([0, 1, 1, 1, 1, 2, 3]);
    expect(result.turnOf[1]).toBe((rows[0] as { message: Message }).message.seq);
  });

  it("ends the line at the icon of the last step, not under it", () => {
    const { result } = view([msg("user", "Go"), ...steps(2)], { streaming: true });
    const flags = result.rows.flatMap((row) => row.kind === "row" && row.step ? [[row.step.joined, row.step.last]] : []);
    expect(flags).toEqual([[false, false], [true, false], [false, true], [true, true]]);
  });

  it("marks where the answer starts, and that work goes on before it", () => {
    const messages = [msg("user", "Go"), ...steps(1)];
    expect(view(messages, { streaming: true }).result).toMatchObject({ answer: null, working: true });
    messages.push(msg("assistant", "Here it is"));
    expect(view(messages, { streaming: true }).result.answer).toBe(3);
  });

  it("keeps the view, and each line, when nothing about them changed", () => {
    const build = createThreadViewBuilder();
    const messages = [msg("user", "Go"), ...steps(2), msg("assistant", "Do", { live: true })];
    const first = view(messages, { streaming: true }, build).result;
    const grown = [...messages.slice(0, -1), { ...messages.at(-1)!, text: "Done, all of it" }];
    expect(view(grown, { streaming: true }, build).result).toBe(first);
    const more = view([...grown, msg("user", "Next")], {}, build).result;
    expect(more.rows[0]).toBe(first.rows[0]);
  });

  it("holds every row in exactly one place, whatever the order of messages", () => {
    // Small deterministic generator: failures can be replayed by their seed.
    for (let seed = 1; seed <= 300; seed++) {
      let state = seed;
      const next = (n: number) => (state = (state * 48271) % 2147483647) % n;
      const messages = Array.from({ length: 1 + next(25) }, () =>
        msg(["user", "assistant", "tool", "thinking", "question"][next(5)], next(6) ? "x" : "y".repeat(600)));
      const options = { streaming: next(2) === 0, autoFold: next(2) === 0, following: next(2) === 0 };
      const { result, rows } = view(messages, options);
      const visible = result.rows.flatMap((row) => row.kind === "row" ? [row.index] : []);
      expect(visible, `seed ${seed}`).toEqual([...new Set(visible)].sort((a, b) => a - b));
      expect(result.places.length, `seed ${seed}`).toBe(rows.length);
      rows.forEach((row, index) => {
        const place = result.rows[result.places[index]];
        expect(place, `seed ${seed} row ${index}`).toBeDefined();
        if (place.kind === "row") expect(place.index, `seed ${seed}`).toBe(index);
        else expect(row.kind === "msg" && row.message.role !== "assistant", `seed ${seed}: hidden card`).toBe(false);
      });
    }
  });
});
