/** A folder an agent works in, with the chat it works for. */
export interface Work {
  path: string;
  /** Title of the chat. */
  title: string;
  engine: string;
  /** Its agent is at work now. */
  working: boolean;
  /** Number of its open pull request. */
  pull?: number;
}

/** In place of a commit: everything a branch has more than the main one. */
export const branchId = (name: string) => `branch:${name}`;
