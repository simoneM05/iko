import { describe, expect, it } from "vitest";
import type { Message } from "@thock/ipc";
import { composePrompt, type AttachmentRef } from "@thock/chat/features/chat/attachment-refs";
import { findTimelineMatches, rowSearchText } from "@thock/chat/features/chat/components/timeline-search";
import { buildRows } from "@thock/chat/features/chat/components/timeline-rows";
import { findJumpMatch } from "@thock/chat/features/chat/timeline-jump";

const chat = { engine: "claude", sessionId: "s2", workspacePath: "/w" };
const cited: AttachmentRef = { kind: "text", id: "c1", name: "Icons", token: "[Icons]", chat };
const photo: AttachmentRef = { kind: "image", id: "p1", name: "Photo 1", token: "[Photo 1]" };
const file: AttachmentRef = { kind: "file", id: "/w/order.ts", name: "order.ts", token: "@/w/order.ts" };

const rowsOf = (...prompts: string[]) =>
  buildRows(prompts.map((text, i): Message => ({ seq: i + 1, role: "user", text, ts: null })));
const jump = (query: string, excerpt: string) => ({ sessionKey: "k", query, excerpt });

describe("a jump from the search of all chats", () => {
  const rows = rowsOf(
    "the icons of the header",
    composePrompt("do it like in [Icons] for the header", [cited], [{ id: "c1", text: "the header, told by another chat", chat }]),
    composePrompt("fix the header in [Photo 1]", [photo], []),
    "one more header",
  );
  // The excerpts are as the index has them.
  it.each([
    ["a cited chat", "do it like in [Icons] for the header", 1],
    ["a photo, up to its block", 'fix the header in [Photo 1]\n\n<attachments id="', 2],
    ["plain words", "the icons of the header", 0],
  ])("lands on the message with %s", (_what, excerpt, row) => {
    const found = findJumpMatch(rows, jump("header", excerpt));
    expect(findTimelineMatches(rows, "header")[found]?.rowIndex).toBe(row);
  });

  it("asks for an earlier page only while the message is not there", () => {
    expect(findJumpMatch(rows, jump("header", "never said header"))).toBe(-1);
    // Words of the block only: the message is there, nothing more to load.
    expect(findJumpMatch(rows, jump("attached image", "[Photo 1]: attached image 1"))).toBe(0);
  });

  it("picks the occurrence of the excerpt within a long message", () => {
    const long = rowsOf(composePrompt("header [Photo 1] first, then the header again", [photo], []));
    expect(findJumpMatch(long, jump("header", "then the header again"))).toBe(1);
  });
});

it("a message is found by the files that hang from it, counted once", () => {
  const [hanging, named] = rowsOf(composePrompt("review this", [file], []), composePrompt("review @/w/order.ts", [file], []));
  expect(rowSearchText(hanging)).toBe("review this\norder.ts");
  expect(rowSearchText(named)).toBe("review @/w/order.ts");
});
