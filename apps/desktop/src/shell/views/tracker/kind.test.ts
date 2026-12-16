import { describe, expect, it } from "vitest";
import { areaOf, customType, groupIssues, kindChoices, kindOf, kindUpdate, statusOf } from "./kind";
import { indexOf } from "./map";
import { issue, labels } from "./test-issue";

describe("issue kind, area and status", () => {
  it("prefers GitHub's issue type, then the labels", () => {
    expect(kindOf(issue(1, { issueType: "Bug", ...labels("enhancement") }))).toBe("bug");
    expect(kindOf(issue(2, labels("wayfinder:grilling", "area: ui")))).toBe("decision");
    expect(kindOf(issue(3, labels("enhancement")))).toBe("feature");
    expect(kindOf(issue(4, labels("area: ui", "documentation-later")))).toBe("other");
    const epic = issue(5, { issueType: "Epic", ...labels("bug") });
    expect([kindOf(epic), customType(epic)]).toEqual(["other", "Epic"]);
    expect(customType(issue(6, { issueType: "Task" }))).toBeNull();
  });

  it("reads the area label", () => {
    expect(areaOf(issue(1, labels("bug", "area: costi e limiti")))).toBe("costi e limiti");
    expect(areaOf(issue(2))).toBeNull();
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

  it("groups by kind in a fixed order and by person with the unassigned last", () => {
    const list = [issue(1, labels("area: b")), issue(2, labels("bug", "area: a")), issue(3, { assignees: ["zoe", "al"] })];
    const index = indexOf(list);
    expect(groupIssues(list, "kind", index).map((g) => g.key)).toEqual(["bug", "other"]);
    expect(groupIssues(list, "area", index).map((g) => g.key)).toEqual(["a", "b", ""]);
    const people = groupIssues(list, "assignee", index);
    expect(people.map((g) => g.key)).toEqual(["al", "zoe", ""]);
    expect(people[2].issues.map((i) => i.number)).toEqual([1, 2]);
    expect(groupIssues(list, "none", index)[0].issues).toHaveLength(3);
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
