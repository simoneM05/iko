import { describe, expect, it } from "vitest";
import { areaName, customType, kindChoices, kindOf, kindUpdate, statusOf } from "./kind";
import { indexOf } from "./map";
import { issue, labels } from "./test-issue";

describe("issue kind, area name and status", () => {
  it("prefers GitHub's issue type, then the labels", () => {
    expect(kindOf(issue(1, { issueType: "Bug", ...labels("enhancement") }))).toBe("bug");
    expect(kindOf(issue(2, labels("wayfinder:grilling", "area: ui")))).toBe("decision");
    expect(kindOf(issue(3, labels("enhancement")))).toBe("feature");
    expect(kindOf(issue(4, labels("area: ui", "documentation-later")))).toBe("other");
    const epic = issue(5, { issueType: "Epic", ...labels("bug") });
    expect([kindOf(epic), customType(epic)]).toEqual(["other", "Epic"]);
    expect(customType(issue(6, { issueType: "Task" }))).toBeNull();
  });

  it("says an area label without its prefix, any other as it is", () => {
    expect(["area: costi e limiti", "Area:ui", "bug"].map(areaName)).toEqual(["costi e limiti", "ui", "bug"]);
  });

  it("says where an issue stands", () => {
    const index = indexOf([
      issue(1),
      issue(2, { blockedBy: [1], assignees: ["me"] }),
      issue(3, { assignees: ["me"] }),
      issue(4, { closed: true }),
      issue(5, { blockedBy: [4] }),
    ]);
    expect([...index.byNumber.values()].map((i) => statusOf(i, index))).toEqual(["ready", "blocked", "doing", "done", "ready"]);
  });
});

describe("changing the kind", () => {
  const choices = kindChoices({
    types: ["Task", "Bug", "Epic"],
    labels: [{ name: "bug", color: "r" }, { name: "wayfinder:grilling", color: "p" }, { name: "area: ui", color: "" }],
  });
  const pick = (kind: string) => choices.find((c) => c.kind === kind)!;

  it("offers GitHub types, then kinds only labels can say", () => {
    expect(choices.map((c) => c.type ?? c.label!.name)).toEqual(["Bug", "Task", "wayfinder:grilling", "Epic"]);
  });

  it("replaces whatever said the old kind and keeps the other labels", () => {
    const from = issue(1, { issueType: "Bug", ...labels("bug", "area: ui") });
    expect(kindUpdate(from, pick("decision"))!.update).toEqual({ issueType: "", labels: ["area: ui", "wayfinder:grilling"] });
    expect(kindUpdate(from, pick("task"))!.update).toEqual({ issueType: "Task", labels: ["area: ui"] });
    expect(kindUpdate(from, null)!.update).toEqual({ issueType: "", labels: ["area: ui"] });
  });

  it("leaves the issue with the chosen kind, whatever it was before", () => {
    const starts = [issue(1), issue(2, labels("wayfinder:grilling")), issue(3, { issueType: "Epic", ...labels("bug") }), issue(4, { issueType: "Task" })];
    for (const start of starts) {
      for (const choice of [...choices, null]) {
        const change = kindUpdate(start, choice);
        const after = { ...start, ...change?.patch };
        expect(kindOf(after)).toBe(choice?.kind ?? "other");
        expect(kindUpdate(after, choice)).toBeNull();
      }
    }
  });
});
