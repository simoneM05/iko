import { describe, expect, it } from "vitest";
import { matchMentionEntries, type MentionEntry } from "@thock/files/features/files/mention-files";

function entry(rel: string, isDir = false): MentionEntry {
  const nameStart = rel.lastIndexOf("/") + 1;
  return { rel, name: rel.slice(nameStart), isDir, depth: rel.split("/").length - 1, key: rel.toLowerCase(), nameStart };
}
const match = (query: string, ...entries: MentionEntry[]) =>
  matchMentionEntries(entries, "/p", query).map((found) => found.rel);

describe("matchMentionEntries", () => {
  it("puts a folder called exactly like the query before a file that only starts with it", () => {
    expect(match("components", entry("components.json"), entry("packages/ui/src/components", true)))
      .toEqual(["packages/ui/src/components", "components.json"]);
  });
  it("does the same for the end of a path, whatever the case", () => {
    expect(match("SRC/Components", entry("src/components.json"), entry("packages/ui/src/components", true))[0])
      .toBe("packages/ui/src/components");
  });
  it("prefers the shorter path between two folders with that name", () => {
    expect(match("components", entry("packages/ui/src/components", true), entry("src/components", true))[0])
      .toBe("src/components");
  });
});
