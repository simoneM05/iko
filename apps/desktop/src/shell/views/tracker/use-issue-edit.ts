import { useState } from "react";
import { ipc, type GithubIssue, type GithubIssueUpdate, type GithubRelationChange } from "@thock/ipc/ipc";
import { errorKey } from "./errors";

/** The changes one issue accepts. Each is sent at once, one at a time (labels
 *  and people are sent as whole sets: two at once would undo each other), and
 *  shown only after GitHub accepted it. All resolve to whether it did. */
export interface IssueEdit {
  saving: boolean;
  /** The last change was accepted, and nothing was sent since. */
  saved: boolean;
  update: (update: GithubIssueUpdate, patch: Partial<GithubIssue>) => Promise<boolean>;
  relate: (change: GithubRelationChange, patch: Partial<GithubIssue>) => Promise<boolean>;
  comment: (body: string) => Promise<boolean>;
}

export function useIssueEdit(props: {
  path: string;
  issue: GithubIssue;
  onChanged: (number: number, patch: Partial<GithubIssue>) => void;
  onError: (key: string | null) => void;
}): IssueEdit {
  const { path, issue } = props;
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const send = async (write: () => Promise<void>, patch: Partial<GithubIssue>) => {
    if (saving) return false;
    setSaving(true);
    setSaved(false);
    props.onError(null);
    try {
      await write();
      setSaved(true);
      props.onChanged(issue.number, patch);
      return true;
    } catch (e) {
      props.onError(errorKey(e));
      return false;
    } finally {
      setSaving(false);
    }
  };
  return {
    saving,
    saved,
    update: (update, patch) => send(() => ipc.gitGithubIssueUpdate(path, issue.number, update), patch),
    relate: (change, patch) => send(() => ipc.gitGithubIssueRelation(path, issue.number, change), patch),
    comment: (body) => send(() => ipc.gitGithubIssueComment(path, issue.number, body), { comments: issue.comments + 1 }),
  };
}
