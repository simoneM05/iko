// @vitest-environment node
import { describe, expect, it } from "vitest";
import { rememberModel, shortModelList } from "@thock/chat/components/application/ai-chat/recent-models";

const options = [
  { id: "claude", label: "Claude" },
  { id: "codex", label: "Codex" },
  { id: "grok", label: "Grok", disabled: true },
];
const modelsByEngine = {
  claude: ["opus", "sonnet", "haiku"].map((id) => ({ id, label: id })),
  codex: ["sol", "mini", "nano", "max"].map((id) => ({ id, label: id })),
  grok: [{ id: "g", label: "g" }],
};
const list = (recent: { engine: string; id: string }[], value = "claude", models: Record<string, string> = { claude: "opus", codex: "sol", grok: "g" }) =>
  shortModelList({ recent, options, value, models, modelsByEngine }).map((r) => r.label);

describe("short model list", () => {
  it("starts with what each installed engine is set to, then the engine in use", () => {
    expect(list([])).toEqual(["opus", "sol", "sonnet", "haiku"]);
  });

  it("puts the recent ones first, once each, and drops those no longer offered", () => {
    expect(list([{ engine: "codex", id: "mini" }, { engine: "claude", id: "gone" }, { engine: "claude", id: "opus" }]))
      .toEqual(["mini", "opus", "sol", "sonnet", "haiku"]);
  });

  it("never loses the one in use", () => {
    const recent = ["sol", "mini", "nano", "max"].map((id) => ({ engine: "codex", id }));
    const rows = list([...recent, { engine: "claude", id: "haiku" }]);
    expect(rows).toHaveLength(5);
    expect(rows).toContain("opus");
  });

  it("leaves out the engines that cannot be picked now", () => {
    const locked = options.map((o) => ({ ...o, disabled: o.id !== "claude" }));
    const rows = shortModelList({
      recent: [{ engine: "codex", id: "sol" }], options: locked, value: "claude", models: { claude: "sonnet", codex: "sol" }, modelsByEngine,
    });
    expect(rows.map((r) => r.label)).toEqual(["sonnet", "opus", "haiku"]);
  });

  it("an engine without a catalog is listed by its name", () => {
    expect(shortModelList({ recent: [], options, value: "claude", models: {}, modelsByEngine: {} }).map((r) => r.label))
      .toEqual(["Claude Code", "Codex CLI"]);
  });

  it("a known pick keeps its place, a new one goes on top, five at most", () => {
    const a = { engine: "claude", id: "opus" };
    const b = { engine: "codex", id: "sol" };
    const recent = [a, b];
    expect(rememberModel(recent, b)).toEqual(recent);
    let many = recent;
    for (const id of ["mini", "nano", "max", "x"]) many = rememberModel(many, { engine: "codex", id });
    expect(many.map((m) => m.id)).toEqual(["x", "max", "nano", "mini", "opus"]);
  });
});
