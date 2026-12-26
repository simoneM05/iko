import { describe, expect, it } from "vitest";
import { ago } from "@thock/agents/features/skills/SkillCard";
import { firstSentence, lookOf } from "@thock/agents/features/skills/looks";

describe("how a skill looks", () => {
  it("is the same every time, from the name first", () => {
    const bug = lookOf("diagnosing-bugs", "Reads charts.");
    expect(lookOf("diagnosingBugs", "")).toEqual(bug);
    expect(lookOf("zzz", "Finds bugs. Also charts.")).toEqual(bug);
    expect(lookOf("zzz", "")).toEqual(lookOf("zzz", ""));
  });

  it("says only the first sentence", () => {
    expect(firstSentence(" Test first. Use when asked. ")).toBe("Test first.");
    expect(firstSentence("Works with v1.2 files")).toBe("Works with v1.2 files");
    expect(firstSentence("まずテスト。次にコード")).toBe("まずテスト。");
    expect(firstSentence("")).toBe("");
  });

  it("says when it was last used in plain words", () => {
    const day = 86_400_000;
    expect([0, 1, 14, 60].map((days) => ago(0, "en", days * day))).toEqual(["today", "yesterday", "2 weeks ago", "2 months ago"]);
    // A clock that is ahead never says "tomorrow".
    expect(ago(day, "en", 0)).toBe("today");
  });
});
