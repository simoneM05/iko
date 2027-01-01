import { messageChat } from "@thock/chat/features/chat/handoff/message-chat";
import { useChatStore } from "@thock/chat/features/chat/store";
import { ipc, worktreeMetaOf, type Workspace } from "@thock/ipc";
import { listen } from "@thock/ipc/transport";
import { subscribeTauriEvent } from "@thock/ipc/hooks/use-tauri-event";
import { useReaders } from "@thock/workbench/features/site/readers";
import { answerAgent } from "./app-control";
import { startMcpChatRun } from "./session-run-bridge";
import { createMcpWorktree } from "./worktree-bridge";
import {
  defaultWorktreePath,
  parsePrInput,
  randomBranchSuffix,
  suggestPrBranch,
} from "@thock/git/features/worktree/pr-input";

/**
 * Desktop executor for Settings → MCP server: the backend MCP server sends create-worktree and open-session requests
 * only to the main window (`mcp-server://request`); here they run through the host pipeline
 * (worktree-bridge / session-run-bridge), and the answer goes back through `mcp_server_reply`.
 * So a worktree created via MCP gets a creation progress row, and the session it opens lands in the sidebar where it can be watched and stopped,
 * exactly like one the user started themselves.
 * The same channel brings what the agents of Kitsubi's own chats ask of the window (app-control.ts).
 */

/** Owner id the host bridges use when recording these turns and worktrees. */
const OWNER = "host:mcp-server";
/** At most how many open workspaces an error lists, to help the caller fix the path. */
const LISTED_WORKSPACES = 20;

interface McpRequest {
  requestId: string;
  kind: string;
  args: Record<string, unknown>;
}

/** Worktrees being created for the same repo and PR: a retry or concurrent call awaits the same creation instead of making another. */
const creating = new Map<string, Promise<unknown>>();

/** Desktop only; the returned function unsubscribes (effect cleanup, no double subscription on HMR). */
export function startMcpServerRequests(): () => void {
  // Until they are read, the sites allowed for good are asked for again.
  let left = 5;
  let retry: ReturnType<typeof setTimeout> | undefined;
  const readSites = () =>
    void ipc.getAppSettings().then(
      (settings) => useReaders.getState().known(settings?.appSites ?? {}),
      (cause) => {
        console.warn("the sites agents may use were not read", cause);
        if (left-- > 0) retry = setTimeout(readSites, 3000);
      },
    );
  readSites();
  const stopListening = subscribeTauriEvent(() =>
    listen<McpRequest>("mcp-server://request", (event) => {
      void answer(event.payload);
    }),
  );
  return () => {
    left = 0;
    clearTimeout(retry);
    stopListening();
  };
}

async function answer(request: McpRequest): Promise<void> {
  let result: unknown = null;
  let error: string | null = null;
  try {
    result = await handle(request);
  } catch (cause) {
    error = cause instanceof Error ? cause.message : String(cause);
  }
  await ipc.mcpServerReply(request.requestId, result, error).catch(() => {
    // If the reply can't get through, the backend reports a timeout to the caller; nothing else to do here.
  });
}

export async function handle(request: McpRequest): Promise<unknown> {
  const args = request.args;
  switch (request.kind) {
    case "open_pr_worktree":
      return openPrWorktree(text(args.repoPath), text(args.pr));
    case "run":
      return startRun(args);
    case "app_control":
      // Of the chats, not of what is on screen: the classic interface has it too.
      return args.tool === "message_chat" ? messageChat(text(args.chat), text(args.message)) : answerAgent(args);
    default:
      throw new Error(`unknown request ${request.kind}`);
  }
}

async function openPrWorktree(repoPath: string, pr: string) {
  const workspaces = useChatStore.getState().workspaces;
  const repos = workspaces.filter((workspace) => workspace.kind !== "worktree");
  const repo = repos.find((workspace) => workspace.path === repoPath);
  if (!repo) throw new Error(notOpen("repo_path", repoPath, repos));
  const prNumber = parsePrInput(pr);
  if (!prNumber) throw new Error("pr must be a PR number, #number or GitHub URL");

  const key = `${repo.id}#${prNumber}`;
  const inFlight = creating.get(key);
  if (inFlight) return inFlight;
  const existing = workspaces.find(
    (workspace) =>
      workspace.kind === "worktree" &&
      workspace.parentId === repo.id &&
      worktreeMetaOf(workspace)?.prNumber === prNumber,
  );
  if (existing) {
    return {
      worktreePath: existing.path,
      branch: worktreeMetaOf(existing)?.branch ?? null,
      created: false,
    };
  }

  const creation = createPrWorktree(repo, repoPath, pr, prNumber);
  creating.set(key, creation);
  try {
    return await creation;
  } finally {
    creating.delete(key);
  }
}

async function createPrWorktree(repo: Workspace, repoPath: string, pr: string, prNumber: number) {
  const suffix = randomBranchSuffix();
  const draft = suggestPrBranch(prNumber, null, suffix);
  const preview = await ipc.gitResolvePr(repoPath, pr, draft, defaultWorktreePath(repoPath, draft));
  const branch = suggestPrBranch(prNumber, preview.title, suffix);
  const prUrl = pr.includes("github.com")
    ? pr
    : preview.repo
      ? `https://github.com/${preview.repo}/pull/${prNumber}`
      : null;
  const { worktreePath } = await createMcpWorktree(OWNER, {
    repoPath,
    parentWorkspaceId: repo.id,
    branch,
    prNumber,
    prTitle: preview.title ?? null,
    prUrl,
  });
  return {
    worktreePath,
    branch,
    created: true,
    pr: {
      number: prNumber,
      url: prUrl,
      title: preview.title ?? null,
      author: preview.author ?? null,
      additions: preview.additions ?? null,
      deletions: preview.deletions ?? null,
      state: preview.state ?? null,
    },
  };
}

async function startRun(args: Record<string, unknown>) {
  const workspacePath = text(args.workspacePath);
  const workspaces = useChatStore.getState().workspaces;
  if (!workspaces.some((workspace) => workspace.path === workspacePath)) {
    throw new Error(notOpen("workspace_path", workspacePath, workspaces));
  }
  return startMcpChatRun(OWNER, {
    engine: text(args.engine),
    prompt: text(args.prompt),
    workspacePath,
    model: optionalText(args.model),
    effort: optionalText(args.effort),
    sessionId: optionalText(args.sessionId),
  });
}

function notOpen(field: string, path: string, open: Workspace[]): string {
  const listed = open.slice(0, LISTED_WORKSPACES).map((workspace) => workspace.path);
  return `${field} ${path} is not open in Kitsubi. Open ones: ${listed.join(", ") || "none"}`;
}

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function optionalText(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value : null;
}
