import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { Stats } from "@thock/git/features/git/panel/Stats";
import { useWorkSums } from "@thock/git/features/git/panel/use-work-sums";
import { useGitStore } from "@thock/git/features/git/store";
import { useWorktreeStore } from "@thock/git/features/worktree/store";
import { Icon, kx } from "@thock/ui/kit/primitives";
import { openLink } from "@thock/workbench/features/site/open-link";
import { useMine } from "@thock/workbench/mine";
import { TRAY_BUTTON } from "../../../components/application/ai-chat/tray-styles";
import { useApart, useNewWorktree } from "../new-worktree";
import { openChanges } from "../open-changes";
import { useChatStore, type ActiveSession } from "../store";
import { useCopy } from "../work-folder";

const FACT = "flex min-w-0 items-center gap-1.5 px-1.5 text-[12.5px] leading-5 text-muted-foreground";
const MAIN = new Set(["main", "master"]);

/** Where a chat not sent yet will work, when that is not its folder. */
export function useApartNote(active: ActiveSession | null) {
  const { t } = useTranslation();
  const from = useApart(active);
  const making = useNewWorktree((s) => (active?.sessionId === null ? s.making[active.workspacePath] : undefined));
  if (making !== undefined) {
    return (
      <button type="button" data-apart="making" className={TRAY_BUTTON} title={t("common.cancel")} disabled={making === ""} onClick={() => useWorktreeStore.getState().cancel(making)}>
        <Icon name="branch" className="size-3.5 shrink-0" />
        <span className="k-title-light truncate">{t("worktree.place.making")}</span>
        <Icon name="close" className="size-3 shrink-0 opacity-70" />
      </button>
    );
  }
  return from === null ? undefined : (
    <span data-apart="note" className={FACT}>
      <Icon name="branch" className="size-3.5 shrink-0" />
      <span className="truncate">{t("worktree.place.apart", { branch: from })}</span>
    </span>
  );
}

/** The branch of a chat in its own copy. It is the chat's: nothing to choose. */
export function useCopyBranch(active: ActiveSession | null) {
  const copy = useCopy(active);
  const branch = useGitStore((s) => (copy ? s.statusByWorkspace[copy]?.branch : undefined));
  return copy && branch ? (
    <span data-copy-branch className={kx(FACT, "min-w-20")} title={branch}>
      <Icon name="branch" className="size-3.5 shrink-0" />
      <span className="truncate">{branch}</span>
    </span>
  ) : undefined;
}

/** The work of a chat, after its branch: what changed, which opens over it,
 *  then its pull request, or the button that asks the agent for one. */
export function WorkTray({ active, streaming }: { active: ActiveSession; streaming: boolean }) {
  const { t } = useTranslation();
  const folder = useCopy(active) ?? active.workspacePath;
  const status = useGitStore((s) => s.statusByWorkspace[folder]);
  const pull = useChatStore((s) => s.sessions.find((each) => each.engine === active.engine && each.sessionId === active.sessionId)?.pullUrl) ?? null;
  const sums = useWorkSums(folder);
  const state = useMine((s) => s.data?.pulls.items.find(({ url }) => url === pull)?.state);

  // Read for the chat on screen, and again when its agent ends.
  const was = useRef(streaming);
  useEffect(() => {
    const ended = was.current && !streaming;
    was.current = streaming;
    void useGitStore.getState().refresh(folder, ended).catch(() => undefined);
    if (ended && pull) void useMine.getState().read();
  }, [folder, streaming, pull]);

  if (!status) return null;
  const ready = !pull && !streaming && !MAIN.has(status.branch ?? "") && sums !== null;
  return (
    <>
      {sums && (
        <button type="button" data-work-changes className={kx(TRAY_BUTTON, "shrink-0")} title={t("worktree.changes")} aria-label={t("worktree.changes")} onClick={() => openChanges(folder)}>
          <Stats {...sums} />
        </button>
      )}
      {ready && (
        <button type="button" data-work-open-pull className={kx(TRAY_BUTTON, "k-fade shrink-0 font-medium text-foreground")} onClick={() => void useChatStore.getState().send(t("worktree.pull.ask"), [], undefined, active)}>
          <Icon name="pullRequest" className="size-3.5 shrink-0" />
          {t("worktree.pull.open")}
        </button>
      )}
      {pull && (
        <button type="button" data-work-pull className={kx(TRAY_BUTTON, "shrink-0")} title={t("shell.pull", { number: pull.split("/").pop() })} onClick={() => openLink(pull)}>
          <Icon name="pullRequest" className="size-3.5 shrink-0" />
          <span className="k-tnum">#{pull.split("/").pop()}</span>
          {state && <span className={kx(state === "checksRunning" && "k-title-light", state === "checksFailed" && "text-error")}>{t(`worktree.pull.state.${state}`)}</span>}
        </button>
      )}
    </>
  );
}
