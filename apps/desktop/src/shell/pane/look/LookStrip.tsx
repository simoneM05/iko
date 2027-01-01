import { useEffect, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useChatStore } from "@thock/chat/features/chat/store";
import { ownerWorkspacePath } from "@thock/chat/features/chat/session-owner";
import { changedFiles } from "@thock/git/features/git/changed-files";
import { ipc, type WorktreeInfo } from "@thock/ipc";
import { errorText } from "@thock/ipc/errors";
import { isWeb } from "@thock/ipc/platform";
import { Dropdown, DropdownDivider, DropdownItem, DropdownPopover, DropdownTrigger } from "@thock/ui/components/base/dropdown/dropdown";
import { PlainButton } from "@thock/ui/components/base/buttons/plain-button";
import { Icon, IconButton } from "@thock/ui/kit/primitives";
import { dismissCenterSurfaces } from "@thock/workbench/features/chat/center-surfaces";
import { checkLook, dismissAgentWorktree, folderKey, forgetGone, lookAt, useLookedFolder, useLooking, worktreeAt, worktreeName } from "@thock/workbench/looking";
import { reportActionError } from "@thock/workbench/session";
import type { PaneId } from "../../layout-state";
import { useAgentWorktree } from "./use-look";

/** The panels that show the folder looked at; the others stay on the
 *  conversation's. */
export const LOOKING_PANES: readonly PaneId[] = ["changes", "files", "terminal"];

const NO_WORKTREES: WorktreeInfo[] = [];
/** How many worktrees are counted at the same time. */
const AT_ONCE = 3;

const choose = (chat: string, project: string, path: string | null) =>
  lookAt(chat, project, path).catch((error: unknown) => reportActionError(errorText(error)));

/** A new conversation in the worktree, listed under its project. */
async function talkIn(project: string, { path, branch }: Pick<WorktreeInfo, "path" | "branch">): Promise<void> {
  const { workspaces, refreshWorkspaces, startNewChat } = useChatStore.getState();
  const known = workspaces.find((workspace) => folderKey(workspace.path) === folderKey(path));
  if (!known) {
    const owner = ownerWorkspacePath(project, workspaces.map((workspace) => workspace.path));
    const parent = workspaces.find((workspace) => workspace.path === owner);
    if (!parent) throw new Error(`no project holds ${project}`);
    await ipc.addWorktreeWorkspace(path, parent.parentId ?? parent.id, branch ? { worktree: { branch } } : undefined);
    await refreshWorkspaces();
  }
  startNewChat(known?.path ?? path, undefined, dismissCenterSurfaces);
}

/** The changed files of each worktree, read when the list opens. */
function useCounts(open: boolean, worktrees: readonly WorktreeInfo[]): Record<string, number> {
  const [counts, setCounts] = useState<Record<string, number>>({});
  useEffect(() => {
    if (!open) return;
    let on = true;
    const waiting = worktrees.filter((worktree) => !worktree.prunable);
    const work = async () => {
      for (let next = waiting.shift(); on && next; next = waiting.shift()) {
        const { path } = next;
        // No number is shown for one that cannot be read; choosing it says why.
        const count = await ipc.gitStatus(path).then((status) => changedFiles(status).length, () => null);
        if (on && count !== null) setCounts((old) => ({ ...old, [path]: count }));
      }
    };
    for (let i = 0; i < AT_ONCE; i++) void work();
    return () => {
      on = false;
    };
  }, [open, worktrees]);
  return counts;
}

/**
 * Over the header of Git, Files and Terminal: the folder they look at. Only
 * with something to choose, or to say.
 */
export function LookStrip({ pane, chat, project }: { pane: PaneId; chat: string; project: string }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const worktrees = useLooking((s) => s.lists[project]) ?? NO_WORKTREES;
  const failed = useLooking((s) => s.failed[project]);
  const gone = useLooking((s) => s.gone[chat]);
  const dismissed = useLooking((s) => s.dismissed[chat]);
  const asked = useLooking((s) => s.asked === chat);
  const chosen = useLooking((s) => s.looks[chat]);
  const folder = useLookedFolder(chat, project) ?? project;
  const agent = useAgentWorktree(chat, project);
  const counts = useCounts(open, worktrees);
  const own = worktreeAt(worktrees, project);
  const here = worktreeAt(worktrees, folder);
  const away = folder !== project;
  // Remembered from before, and Kitsubi could not open it again.
  const closed = !away && failed ? chosen : undefined;

  // From the palette, which opens the Git panel first.
  useEffect(() => {
    if (!asked || pane !== "changes") return;
    useLooking.setState({ asked: null });
    setOpen(true);
  }, [asked, pane]);

  if (isWeb || (worktrees.length < 2 && !away && !gone && !closed)) return null;
  const name = here ? worktreeName(here) : folder.split(/[\\/]/).pop();
  return (
    <div data-panel-grab data-look className="shrink-0 px-2 pt-2">
      <div className="flex h-8 items-center gap-1">
        <Dropdown
          isOpen={open}
          onOpenChange={(next) => {
            setOpen(next);
            if (next) void checkLook(chat, project);
          }}
        >
          <DropdownTrigger
            aria-label={t("worktree.look.current", { name })}
            className="flex h-8 min-w-0 items-center gap-1.5 rounded-lg px-2 text-[13px] text-muted-foreground hover:bg-(--k-glass-hover) hover:text-foreground"
          >
            <span className="shrink-0">{t("worktree.look.label")}</span>
            <Icon name="branch" size="inline" />
            <span className="truncate font-medium text-foreground">{name}</span>
            <Icon name="collapse" size="inline" />
          </DropdownTrigger>
          <DropdownPopover aria-label={t("worktree.look.label")} placement="bottom start" className="max-h-80! w-[340px] max-w-[calc(100vw-2rem)]">
            {failed && <p role="alert" className="px-2 py-1.5 text-[13px] break-words text-destructive">{failed}</p>}
            {worktrees.map((worktree) => {
              const isOwn = worktree === own;
              const row = (
                <Row
                  worktree={worktree}
                  under={worktree.prunable ? t("worktree.missingDirectory") : isOwn ? t("worktree.look.own") : worktree.path}
                  count={counts[worktree.path]}
                  working={worktree === agent}
                />
              );
              if (worktree.prunable) return <div key={worktree.path} className="flex min-w-0 items-center gap-2 px-2 py-1.5 opacity-60">{row}</div>;
              return (
                <DropdownItem
                  key={worktree.path}
                  selected={worktree === here}
                  className="px-2 py-1.5"
                  onSelect={() => {
                    setOpen(false);
                    void choose(chat, project, isOwn ? null : worktree.path);
                  }}
                >
                  {row}
                </DropdownItem>
              );
            })}
            {away && here && (
              <>
                <DropdownDivider />
                <DropdownItem
                  className="px-2 py-1.5"
                  onSelect={() => {
                    setOpen(false);
                    talkIn(project, here).catch((error: unknown) => reportActionError(errorText(error)));
                  }}
                >
                  <Icon name="newConversation" />
                  <span>{t("worktree.look.talk")}</span>
                </DropdownItem>
              </>
            )}
          </DropdownPopover>
        </Dropdown>
        {away && <IconButton icon="back" size="sm" label={t("worktree.look.back")} onClick={() => void choose(chat, project, null)} />}
      </div>
      <div aria-live="polite">
        {gone ? (
          <Notice text={t("worktree.look.gone", { name: gone.branch ?? gone.path })} onClose={() => forgetGone(chat)} />
        ) : closed ? (
          <Notice text={t("worktree.look.notOpened", { name: closed.branch ?? closed.path, reason: failed })} onClose={() => void choose(chat, project, null)} />
        ) : agent && agent !== here && dismissed !== agent.path ? (
          <Notice text={t("worktree.look.agent", { name: worktreeName(agent) })} onClose={() => dismissAgentWorktree(chat, agent.path)}>
            <PlainButton onClick={() => void choose(chat, project, agent.path)} className="shrink-0 rounded-md px-1.5 font-medium text-foreground hover:bg-(--k-glass-hover)">
              {t("worktree.look.go")}
            </PlainButton>
          </Notice>
        ) : null}
      </div>
    </div>
  );
}

function Row({ worktree, under, count, working }: { worktree: WorktreeInfo; under: string; count: number | undefined; working: boolean }) {
  const { t } = useTranslation();
  return (
    <>
      <Icon name="branch" className="text-muted-foreground" />
      <span className="min-w-0 flex-1 text-left">
        <span className="flex min-w-0 items-baseline gap-1.5">
          <span className="truncate font-medium">{worktreeName(worktree)}</span>
          {worktree.branch === null && <span className="shrink-0 text-[12px] text-muted-foreground">{t("worktree.look.detached")}</span>}
          {worktree.locked && <span title={worktree.lockReason} className="shrink-0 text-[12px] text-muted-foreground">{t("worktree.look.locked")}</span>}
          {working && <span className="shrink-0 text-[12px] text-muted-foreground">{t("worktree.look.agentHere")}</span>}
        </span>
        <span title={worktree.path} className="block truncate text-[12px] text-muted-foreground">{under}</span>
      </span>
      {count !== undefined && count > 0 && <span className="k-tnum shrink-0 text-[12px] text-muted-foreground">{t("git.fileCount", { count })}</span>}
    </>
  );
}

function Notice({ text, onClose, children }: { text: string; onClose: () => void; children?: ReactNode }) {
  const { t } = useTranslation();
  return (
    <div className="mt-1 flex min-h-8 items-center gap-1 rounded-lg bg-(--k-glass-hover) py-1 pr-1 pl-2.5 text-[13px] text-muted-foreground">
      <span className="min-w-0 flex-1 break-words">{text}</span>
      {children}
      <IconButton icon="close" size="sm" label={t("common.close")} onClick={onClose} />
    </div>
  );
}
