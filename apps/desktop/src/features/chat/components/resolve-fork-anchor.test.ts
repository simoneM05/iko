import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { resolveForkAnchors } from "@thock/chat/features/chat/components/MessageTimeline";
import type { Message } from "@thock/ipc";

const msg = (seq: number, role: string, text: string): Message => ({
  seq,
  role,
  text,
  ts: null,
});

/** A settled two-turn conversation: U1 A1 U2 A2. */
const convo: Message[] = [
  msg(1, "user", "Hi, who are you?"),
  msg(2, "assistant", "Hi, I'm Claude."),
  msg(3, "user", "Help me look at this bug"),
  msg(4, "assistant", "Let's look at this part first…"),
];

describe("resolveForkAnchors", () => {
  const anchorFor = (rows: Message[], row: Message) => resolveForkAnchors(rows).get(row) ?? null;

  it("resolves an assistant row to its own turn's user message", () => {
    expect(anchorFor(convo, convo[3])).toEqual({
      text: "Help me look at this bug",
      seq: 3, tail: 0,
    });
    // The first reply → the first turn's prompt.
    expect(anchorFor(convo, convo[1])).toEqual({
      text: "Hi, who are you?",
      seq: 1, tail: 0,
    });
  });

  it("resolves a user row to its OWN turn (that turn is included in the branch)", () => {
    // Clicking user prompt U2 = fork from the **end** of the "U2/A2" turn, so the
    // branch includes the U2 turn. (Clicking the assistant reply of the same turn
    // must give the same fork point, or the result would depend on where you click.)
    expect(anchorFor(convo, convo[2])).toEqual({
      text: "Help me look at this bug",
      seq: 3, tail: 0,
    });
    expect(anchorFor(convo, convo[0])).toEqual({
      text: "Hi, who are you?",
      seq: 1, tail: 0,
    });
    expect(anchorFor(convo, convo[2])).toEqual(
      anchorFor(convo, convo[3]),
    );
  });

  it("returns null when the turn's user message is not loaded", () => {
    // Virtualization/paging cut the turn's prompt out of the window: better no entry than a guessed position.
    const tailOnly = [msg(9, "assistant", "Answer")];
    expect(anchorFor(tailOnly, tailOnly[0])).toBeNull();
  });

  it("skips card rows (grant / question / plan_review) when walking back", () => {
    const withCard: Message[] = [
      msg(1, "user", "Prompt"),
      msg(2, "grant", "Grant"),
      msg(3, "question", "Q&A"),
      msg(4, "assistant", "Answer"),
    ];
    expect(anchorFor(withCard, withCard[3])).toEqual({
      text: "Prompt",
      seq: 1, tail: 0,
    });
  });

  it("locates a blank-text turn (image-only) instead of hiding the entry", () => {
    // Image-only turn: it can be located (valid seq) but its text is empty. Returning
    // null would make the entry vanish, and the user could not tell "this message is
    // not supported" from "the feature is broken" — so this requires an anchor with
    // empty text and the right seq; the caller greys it out and explains why.
    const blank: Message[] = [msg(1, "user", "   "), msg(2, "assistant", "Image")];
    expect(anchorFor(blank, blank[1])).toEqual({ text: "   ", seq: 1, tail: 0 });
    expect(anchorFor(blank, blank[1])?.text.trim()).toBe("");
  });

  it("returns null for an empty list", () => {
    expect(anchorFor([], msg(1, "assistant", "x"))).toBeNull();
  });

  it("matches a backward search and a suffix count for every row, even with repeated text and seq", () => {
    const row = fc.tuple(
      fc.integer({ min: 0, max: 4 }),
      fc.constantFrom("user", "assistant", "tool", "question", "grant", "plan_review"),
      fc.constantFrom("continue", "", "  ", "🙂", "Question\n\n## Agent Role and Instructions"),
    ).map(([seq, role, text]) => msg(seq, role, text));
    fc.assert(fc.property(fc.array(row, { maxLength: 48 }), rows => {
      const anchors = resolveForkAnchors(rows);
      for (let i = 0; i < rows.length; i++) {
        const user = rows.slice(0, i + 1).findLast(m => m.role === "user");
        const tail = rows.slice(i + 1).filter(m => m.role === "user" && m.text === user?.text).length;
        expect(anchors.get(rows[i])).toEqual(user && { text: user.text, seq: user.seq, tail });
      }
    }), { seed: 20261211, numRuns: 150 });
  });

  it("reuses the same anchor across renders and rows of one turn", () => {
    const anchors = resolveForkAnchors(convo);
    const again = resolveForkAnchors([...convo]);
    for (const message of convo) {
      expect(again.get(message)).toBe(anchors.get(message));
    }
    expect(anchors.get(convo[2])).toBe(anchors.get(convo[3]));
    expect(anchors.get({ ...convo[2] })).toBeUndefined();
  });

  it("rows before the first user message have no anchor", () => {
    const rows = [msg(1, "assistant", "Opening line"), msg(2, "user", "Question")];
    const anchors = resolveForkAnchors(rows);
    expect(anchors.get(rows[0])).toBeUndefined();
    expect(anchors.get(rows[1])).toEqual({ text: "Question", seq: 2, tail: 0 });
  });

  it("card rows (non-user) do not break the current anchor", () => {
    const rows = [
      msg(1, "user", "Question"),
      msg(2, "tool", "Grant card"),
      msg(3, "assistant", "Answer"),
    ];
    const anchors = resolveForkAnchors(rows);
    // The card row and the assistant row after it both belong to the same user message.
    expect(anchors.get(rows[1])).toEqual({ text: "Question", seq: 1, tail: 0 });
    expect(anchors.get(rows[2])).toEqual({ text: "Question", seq: 1, tail: 0 });
  });
});
describe("resolveForkAnchors tail (index among same-text prompts, counted from the end)", () => {
  it("gives 2/1/0 for repeated identical prompts so the backend can locate the exact one", () => {
    // Real-device bug: sending "continue" three times in a row and forking from the
    // middle one returned all three turns. Frontend and backend seq come from
    // different sources, so tail disambiguates (it depends only on order, not numbering).
    const rows = [msg(1, "user", "continue"), msg(2, "user", "continue"), msg(3, "user", "continue")];
    const anchors = resolveForkAnchors(rows);
    expect(anchors.get(rows[0])?.tail).toBe(2);
    expect(anchors.get(rows[1])?.tail).toBe(1);
    expect(anchors.get(rows[2])?.tail).toBe(0);
  });

  it("different texts each count from 0", () => {
    const rows = [msg(1, "user", "A"), msg(2, "user", "B"), msg(3, "user", "A")];
    const anchors = resolveForkAnchors(rows);
    expect(anchors.get(rows[0])?.tail).toBe(1);
    expect(anchors.get(rows[1])?.tail).toBe(0);
    expect(anchors.get(rows[2])?.tail).toBe(0);
  });
});
