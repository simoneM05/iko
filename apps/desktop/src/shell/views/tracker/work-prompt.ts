import type { TFunction } from "i18next";
import type { GithubIssue, GithubIssueDetail } from "@thock/ipc/ipc";
import { openBlockers, type IssueIndex } from "./map";

/** What the AI is asked to do first. */
export const WORK_MODES = ["plan", "build"] as const;
export type WorkMode = (typeof WORK_MODES)[number];

export interface WorkChoice {
  mode: WorkMode;
  comments: boolean;
}

/**
 * The message a conversation about an issue starts from: what to do, which
 * issue, how it is linked, then its text. It is only written in the field: an
 * issue is someone else's text, so it comes last, under a line that says so,
 * and the user reads and sends it.
 */
export function workPrompt(t: TFunction, issue: GithubIssue, detail: GithubIssueDetail, index: IssueIndex, choice: WorkChoice): string {
  const say = (key: string, values?: object) => t(`views.tracker.workOn.${key}`, { ...values, interpolation: { escapeValue: false } });
  const named = (n: number) => `#${n}${index.byNumber.has(n) ? ` ${index.byNumber.get(n)!.title}` : ""}`;
  const waits = openBlockers(issue, index);
  const body = detail.body.trim();
  const comments = choice.comments ? detail.comments.filter((c) => c.body.trim()) : [];
  const facts = [
    `**${named(issue.number)}**`,
    issue.url,
    issue.parent !== null && say("promptParent", { issue: named(issue.parent) }),
    waits.length > 0 && say("promptWaits", { issues: waits.map(named).join(", ") }),
  ].filter(Boolean);
  return [
    say(`prompt_${choice.mode}`),
    facts.join("\n"),
    (body || comments.length > 0) && say("promptSource"),
    body && `## ${t("views.tracker.description")}\n\n${body}`,
    comments.length > 0 &&
      `## ${say("promptComments")}\n\n${comments.map((c) => `**${c.author || t("views.tracker.you")}** (${c.createdAt.slice(0, 10)}):\n${c.body.trim()}`).join("\n\n")}`,
  ]
    .filter(Boolean)
    .join("\n\n");
}
