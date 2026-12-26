/**
 * IPC shape regression: on desktop `skills_hub_mutate` takes two arguments
 * (`action: String`, `payload: Value`), while queries take (`mode`, `params`).
 * Mutation args were once flattened into one object and invoked directly, so
 * every mutation (install / adopt / sync / uninstall) failed with "invalid args
 * `payload` … missing required key payload".
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn());

vi.mock("@thock/ipc/transport", () => ({ isWeb: false, invoke }));
vi.mock("@thock/agents/features/skills/slash-commands", () => ({
  invalidateSlashCommandCatalog: vi.fn(),
}));

import { SkillsHubError, skillsHubApi } from "@thock/agents/features/skills/api";
import type { DiscoveredSkill } from "@thock/agents/features/skills/types";

const discovered: DiscoveredSkill = {
  key: "anthropics/skills:alpha",
  name: "alpha",
  description: "managed skill",
  directory: "alpha",
  readmeUrl: null,
  repoOwner: "anthropics",
  repoName: "skills",
  repoBranch: "main",
};

describe("skills hub invoke args", () => {
  beforeEach(() => {
    invoke.mockReset();
    invoke.mockResolvedValue({ ok: true });
  });

  it("splits the action from the payload for skills_hub_mutate", async () => {
    await skillsHubApi.setTargets("local:beta", ["claude"]);
    expect(invoke).toHaveBeenCalledWith("skills_hub_mutate", {
      action: "set_targets",
      payload: { id: "local:beta", targets: ["claude"] },
    });
  });

  it("keeps install's skill bag and force inside the payload", async () => {
    await skillsHubApi.install(discovered, ["claude", "codex"], true);
    expect(invoke).toHaveBeenCalledWith("skills_hub_mutate", {
      action: "install",
      payload: {
        force: true,
        skill: {
          name: "alpha",
          description: "managed skill",
          directory: "alpha",
          repoOwner: "anthropics",
          repoName: "skills",
          repoBranch: "main",
        },
        targets: ["claude", "codex"],
      },
    });
  });

  it("sends queries as mode + params, not as a mutation", async () => {
    await skillsHubApi.installed();
    expect(invoke).toHaveBeenCalledWith("skills_hub_query", {
      mode: "installed",
      params: {},
    });
  });

  it("reads what arrives with Claude, and a plugin's skill from its plugin", async () => {
    await skillsHubApi.arriving();
    expect(invoke).toHaveBeenLastCalledWith("skills_hub_query", { mode: "arriving", params: {} });
    await skillsHubApi.content("charts", "site@market");
    expect(invoke).toHaveBeenLastCalledWith("skills_hub_query", { mode: "skill_content", params: { directory: "charts", plugin: "site@market" } });
  });

  it("keeps the kind of a Claude Code switch inside the payload", async () => {
    await skillsHubApi.setClaude({ kind: "skill", names: ["beta"], enabled: false });
    expect(invoke).toHaveBeenCalledWith("skills_hub_mutate", {
      action: "set_claude",
      payload: { kind: "skill", names: ["beta"], enabled: false },
    });
  });

  it("normalizes backend { code, message } errors for callers that branch on code", async () => {
    invoke.mockRejectedValueOnce({ code: "conflict", message: "already managed" });
    const error = await skillsHubApi.uninstall("x").catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(SkillsHubError);
    expect((error as SkillsHubError).code).toBe("conflict");
  });
});
