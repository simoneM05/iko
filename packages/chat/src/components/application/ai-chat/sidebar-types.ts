export type ThreadAction = "pin" | "singleUse" | "rename" | "copyPath" | "copyClaudeResume" | "reveal" | "edit" | "refresh" | "archive" | "delete";

export interface AiChatThread {
  id?: string;
  label: string;
  /** CLI engine id — brand mark rendered left of the label. */
  engine?: string;
  /** Relative-time chip (e.g. "34m"). */
  time: string;
  /** When its last message was; missing for one not sent yet. */
  updatedAt?: number;
  /** Subfolder of the project it runs in, when not the project's own. */
  folder?: string;
  /** GitHub issue it is about, by address. */
  issueUrl?: string;
  /** Pull request it opened, by address. */
  pullUrl?: string;
  isSelected?: boolean;
  pinned?: boolean;
  /** Deleted when its tab is closed, unless the user keeps it. */
  singleUse?: boolean;
  /** A turn is streaming in this session — breathing blue dot unless retrying. */
  streaming?: boolean;
  /** Provider backoff is active; keep the running dot visible but static. */
  retrying?: boolean;
  unseen?: boolean;
  /** Pending tab: no native file exists yet, so only split/delete apply. */
  isDraft?: boolean;
}

export interface AiChatRepo {
  id?: string;
  pinned?: boolean;
  /** Icon chosen for the project (project-icons.tsx); null = folder. */
  icon?: string | null;
  /** Workspace path — the git store's status cache is keyed by it (worktree
   *  child rows read dirty counts through this). */
  path?: string;
  label: string;
  /** Original workspace folder name when `label` is a user-set alias
   *  (surfaced as the row tooltip). */
  originalLabel?: string;
  /** Recent chats listed when the repo is expanded. */
  threads: AiChatThread[];
  /** Max threads listed before collapsing behind a "show more" row. */
  threadLimit?: number;
  /** Expanded on first render (folder-open icon + visible threads). */
  defaultOpen?: boolean;
  /** Worktree child workspaces attached under this repo, each carrying its
   *  own threads; rendered as a WORKTREES group inside the expanded area. */
  worktrees?: AiChatRepo[];
  /** Set on a repo that IS a worktree child row. */
  worktree?: AiChatWorktreeMeta;
}

/** Worktree child metadata on a repo row (set when this repo IS a worktree
 *  child): branch label + PR badge data, from workspace meta. */
export interface AiChatWorktreeMeta {
  branch: string;
  prNumber?: number;
}

/** A workspace group section (second-level workspace groups): named groups render with a
 *  collapsible header; the single `id: null` section is ungrouped repos
 *  rendered flat, exactly as before groups existed. */
export interface AiChatRepoSection {
  id: string | null;
  name: string;
  repos: AiChatRepo[];
}
