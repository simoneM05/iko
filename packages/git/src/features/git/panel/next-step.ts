import type { IconName } from "@thock/ui/kit/icons";
import type { BranchParts, LocalBranch } from "./repo-model";

/** What a branch needs before it is done, in the order the list shows it. The
 *  ones after `review` ask for nothing: each says why. */
export const STEPS = ["working", "commit", "pull", "push", "pr", "review", "clean", "remote", "empty", "idle", "merged"] as const;
export type Step = (typeof STEPS)[number];

export const STEP_ICON: Record<Step, IconName> = {
  working: "working", commit: "commit", pull: "pull", push: "push", pr: "pullRequest", review: "review",
  merged: "done", remote: "cloud", clean: "check", empty: "branch", idle: "queued",
};
export const isQuiet = (step: Step) => STEPS.indexOf(step) > STEPS.indexOf("review");

/** A branch nobody has in a folder is not work in progress after this long. */
const LIVE = 14 * 86_400_000;

/** One step at a time: the next one shows when this is done. */
export function nextStep(branch: LocalBranch, parts: BranchParts, base: string, now: number): Step {
  const { name, path, work, files, tip, behind = 0 } = branch;
  if (work?.working) return "working";
  if (files > 0) return "commit";
  if (behind > 0 && (path || name === base)) return "pull";
  if (parts.merged) return "merged";
  if (!path && name !== base && now - (tip?.authoredAt ?? 0) > LIVE) return "idle";
  if (parts.fresh.length > 0) return "push";
  if (name === base) return "clean";
  if (parts.done.length === 0) return "empty";
  return work?.pull ? "review" : "pr";
}
