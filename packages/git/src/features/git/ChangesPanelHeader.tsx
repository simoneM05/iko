import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import Plus from "lucide-react/dist/esm/icons/plus";
import Search from "lucide-react/dist/esm/icons/search";
import CloudDownload from "lucide-react/dist/esm/icons/cloud-download";
import RefreshCw from "lucide-react/dist/esm/icons/refresh-cw";
import CloudUpload from "lucide-react/dist/esm/icons/cloud-upload";
import FolderTree from "lucide-react/dist/esm/icons/folder-tree";
import List from "lucide-react/dist/esm/icons/list";
import {
  ActionFeedbackIcon,
  useActionFeedback,
  type ActionFeedback,
} from "@thock/ui/components/base/action-feedback";
import {
  Dropdown,
  DropdownDivider,
  DropdownItem,
  DropdownPopover,
  DropdownTrigger,
} from "@thock/ui/components/base/dropdown/dropdown";
import type { ContextMenuEntry } from "@thock/ui/components/context-menu";
import { Button, Icon, IconButton, kx } from "@thock/ui/kit/primitives";
import { type BranchInfo } from "@thock/ipc";
import { ChangesMoreMenu } from "./ChangesMoreMenu";
import { useGitStore } from "./store";

interface ChangesPanelHeaderProps {
  workspacePath: string;
  /** Set when the panel follows the file tree's selection into a repository
   *  other than the workspace root: rendered as a badge so the user can see
   *  which repo stage/commit/pull/push will act on. */
  followedRepoPath?: string;
  notRepo: boolean;
  branch: string | undefined;
  /** Commits ahead of / behind the upstream; undefined hides the indicator. */
  ahead: number | undefined;
  behind: number | undefined;
  branches: BranchInfo[] | undefined;
  pending: Record<string, true>;
  /** First error to surface: a failed action, else the last refresh failure. */
  error: string | null;
  run: (key: string, action: () => Promise<unknown>) => void;
  onDismissError: () => void;
  viewMode?: "flat" | "tree";
  onToggleViewMode?: () => void;
}

/**
 * The Changes pane's one header row (the pane title lives in the top bar):
 * branch chip, ahead/behind counts, pull and push, and a "…" menu with the
 * secondary actions (refresh, list/tree view, new branch). The inline
 * new-branch form and the dismissible error line sit under it.
 */
export function ChangesPanelHeader({
  workspacePath,
  followedRepoPath,
  notRepo,
  branch,
  ahead,
  behind,
  branches,
  pending,
  error,
  run,
  onDismissError,
  viewMode,
  onToggleViewMode,
}: ChangesPanelHeaderProps) {
  const { t } = useTranslation();
  const [branchOpen, setBranchOpen] = useState(false);
  const [creatingBranch, setCreatingBranch] = useState(false);
  const [newBranchName, setNewBranchName] = useState("");
  const [branchQuery, setBranchQuery] = useState("");
  // Spin → check → idle click feedback for refresh (shown on the "…" button
  // it was picked from); check flash only for pull/push (a spinning cloud
  // reads as a glitch, not progress).
  const refreshAction = useActionFeedback({ spin: true });
  const pullAction = useActionFeedback();
  const pushAction = useActionFeedback();

  const handleRefresh = () => {
    if (refreshAction.feedback === "running") return;
    run("refresh", () =>
      // refresh() reports failure through store state instead of throwing.
      refreshAction.start(
        () => useGitStore.getState().refresh(workspacePath, true),
        () => {
          const state = useGitStore.getState();
          return (
            state.errorByWorkspace[workspacePath] != null ||
            state.notRepoByWorkspace[workspacePath] === true
          );
        },
      ),
    );
  };

  const menuEntries: (ContextMenuEntry | "separator")[] = [
    {
      id: "refresh",
      label: t("common.refresh"),
      icon: <Icon name="refresh" size="inline" />,
      disabled: pending.refresh === true,
      onSelect: handleRefresh,
    },
  ];
  if (onToggleViewMode) {
    menuEntries.push({
      id: "view-mode",
      label: viewMode === "tree" ? t("git.viewAsList") : t("git.viewAsTree"),
      icon: viewMode === "tree"
        ? <List aria-hidden className="size-3.5" />
        : <FolderTree aria-hidden className="size-3.5" />,
      onSelect: onToggleViewMode,
    });
  }
  if (!notRepo) {
    menuEntries.push("separator", {
      id: "new-branch",
      label: t("git.newBranch"),
      icon: <Icon name="add" size="inline" />,
      onSelect: () => setCreatingBranch(true),
    });
  }

  return (
    <div className="flex shrink-0 flex-col border-b border-line-subtle">
      <div className="flex h-10 min-w-0 items-center gap-2 px-3">
        {!notRepo && (
          <BranchPicker
            workspacePath={workspacePath}
            branch={branch}
            branches={branches}
            run={run}
            open={branchOpen}
            onOpenChange={setBranchOpen}
            query={branchQuery}
            onQueryChange={setBranchQuery}
            onCreateBranch={() => {
              setBranchOpen(false);
              setCreatingBranch(true);
            }}
          />
        )}
        {followedRepoPath && (
          <span
            className="min-w-0 max-w-32 truncate rounded-md bg-raised px-1.5 py-0.5 text-small text-fg-2"
            title={followedRepoPath}
          >
            {followedRepoPath.split(/[\\/]/).filter(Boolean).at(-1) ?? followedRepoPath}
          </span>
        )}
        {ahead !== undefined && behind !== undefined && (
          <span
            className="k-tnum shrink-0 text-small text-fg-3"
            title={t("git.aheadBehind", { ahead, behind })}
          >
            ↑{ahead} ↓{behind}
          </span>
        )}
        <div className="ml-auto flex shrink-0 items-center gap-0.5">
          {!notRepo && (
            <>
              <SyncButton
                icon={CloudDownload}
                label={t("git.pull")}
                feedback={pullAction.feedback}
                disabled={pending.pull === true}
                onClick={() =>
                  run("pull", () =>
                    pullAction.start(() => useGitStore.getState().pull(workspacePath)),
                  )
                }
              />
              <SyncButton
                icon={CloudUpload}
                label={t("git.push")}
                feedback={pushAction.feedback}
                disabled={pending.push === true}
                onClick={() =>
                  run("push", () =>
                    pushAction.start(() => useGitStore.getState().push(workspacePath)),
                  )
                }
              />
            </>
          )}
          <ChangesMoreMenu
            label={t("git.moreActions")}
            entries={menuEntries}
            glyph={
              refreshAction.feedback === "idle" ? undefined : (
                <ActionFeedbackIcon
                  icon={RefreshCw}
                  feedback={refreshAction.feedback}
                  spin
                  iconClassName="size-3.5"
                />
              )
            }
          />
        </div>
      </div>
      {creatingBranch && (
        <NewBranchForm
          name={newBranchName}
          busy={pending.createBranch === true}
          onNameChange={setNewBranchName}
          onSubmit={(name) =>
            run("createBranch", async () => {
              await useGitStore.getState().createBranch(workspacePath, name);
              setCreatingBranch(false);
              setNewBranchName("");
            })
          }
          onCancel={() => {
            setCreatingBranch(false);
            setNewBranchName("");
          }}
        />
      )}
      {error && <HeaderError message={error} onDismiss={onDismissError} />}
    </div>
  );
}

/** Frameless 24px pull/push button with the check flash after success. */
function SyncButton({
  icon,
  label,
  feedback,
  disabled,
  onClick,
}: {
  icon: typeof CloudDownload;
  label: string;
  feedback: ActionFeedback;
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className={kx(
        "inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-fg-2",
        "transition-colors duration-(--k-dur-instant) hover:bg-hover hover:text-fg-1",
        "disabled:cursor-default disabled:opacity-50",
      )}
    >
      <ActionFeedbackIcon icon={icon} feedback={feedback} iconClassName="size-3.5" />
    </button>
  );
}

/** Branch trigger + searchable popover + the "new branch" entry. */
function BranchPicker({
  workspacePath,
  branch,
  branches,
  run,
  open,
  onOpenChange,
  query,
  onQueryChange,
  onCreateBranch,
}: {
  workspacePath: string;
  branch: string | undefined;
  branches: BranchInfo[] | undefined;
  run: (key: string, action: () => Promise<unknown>) => void;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  query: string;
  onQueryChange: (query: string) => void;
  onCreateBranch: () => void;
}) {
  const { t } = useTranslation();
  const searchRef = useRef<HTMLInputElement>(null);

  // Stale filter text must not survive into the next open.
  useEffect(() => {
    if (!open) onQueryChange("");
  }, [open, onQueryChange]);

  // Focus the filter as the popover opens (autoFocus would move focus on
  // load, which the a11y rules reject).
  useEffect(() => {
    if (open) searchRef.current?.focus();
  }, [open]);

  const filteredBranches = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (branches ?? []).filter(
      (b) => q.length === 0 || b.name.toLowerCase().includes(q),
    );
  }, [branches, query]);

  return (
    <Dropdown
      isOpen={open}
      onOpenChange={(next) => {
        onOpenChange(next);
        // The cached list goes stale when branches change outside the
        // app (CLI checkout/switch); reload on every open.
        if (next) void useGitStore.getState().loadBranches(workspacePath);
      }}
    >
      {/* Branch chip. Typography sits on the inner spans: the trigger's
          class merge does not know the kit's text-* sizes. */}
      <DropdownTrigger
        aria-label={t("git.branch")}
        className="flex h-6 min-w-0 max-w-[240px] items-center gap-1 rounded-md px-1.5 text-fg-1 hover:bg-hover"
      >
        <Icon name="branch" size="inline" className="text-fg-3" />
        <span className="truncate font-code text-small">{branch ?? "…"}</span>
        <Icon name="collapse" size="inline" className="text-fg-3" />
      </DropdownTrigger>
      <DropdownPopover aria-label={t("git.branch")} placement="bottom start" className="max-h-80!">
        {/* Single scroller: the popover itself, capped at 320px
            (react-aria's inline viewport clamp would otherwise let it
            grow to nearly full-window height, so the cap needs the
            important modifier to win). Search and the new-branch footer
            pin via sticky; the rows scroll between them. An inner
            max-h scroll div nested badly here — in short windows the
            clamped popover clipped the inner list and its scrollbar,
            leaving the lower branches unreachable. */}
        <div className="sticky -top-2.5 z-10 -mx-2.5 -mt-2.5 bg-popover px-2.5 pt-2.5 pb-1">
          <div className="flex h-7 items-center gap-1.5 rounded-md border border-line bg-control px-2 focus-within:border-accent-solid">
            <Search aria-hidden className="size-3.5 shrink-0 text-fg-3" />
            <input
              ref={searchRef}
              value={query}
              onChange={(e) => onQueryChange(e.target.value)}
              placeholder={t("git.searchBranches")}
              className="min-w-0 flex-1 bg-transparent text-ui text-fg-1 outline-none placeholder:text-fg-3"
            />
          </div>
        </div>
        {filteredBranches.map((b) => (
          <DropdownItem
            key={b.name}
            selected={b.name === branch}
            className="px-2 py-1.5"
            onSelect={() => {
              onOpenChange(false);
              // "Current" must come from the same source as the trigger
              // label (status.branch): the cached list's isCurrent lags
              // behind external checkouts and would no-op the click.
              if (b.name !== branch) {
                run("checkout", () =>
                  useGitStore.getState().checkout(workspacePath, b.name),
                );
              }
            }}
          >
            <span className="truncate font-code text-small text-fg-1">{b.name}</span>
            {b.isRemote && (
              <span className="ml-auto shrink-0 rounded-md bg-raised px-1.5 py-0.5 text-caption text-fg-3">
                {t("git.remoteBranch")}
              </span>
            )}
          </DropdownItem>
        ))}
        {filteredBranches.length === 0 && (
          <span className="px-2 py-1.5 text-ui text-fg-3">{t("git.noMatchingBranches")}</span>
        )}
        <div className="sticky -bottom-2.5 z-10 -mx-2.5 -mb-2.5 bg-popover px-2.5 pb-2.5">
          <DropdownDivider />
          <DropdownItem className="px-2 py-1.5" onSelect={onCreateBranch}>
            <Plus aria-hidden className="size-3.5 text-fg-2" />
            <span className="text-ui text-fg-1">{t("git.newBranch")}</span>
          </DropdownItem>
        </div>
      </DropdownPopover>
    </Dropdown>
  );
}

/** Inline new-branch form under the header. */
function NewBranchForm({
  name,
  busy,
  onNameChange,
  onSubmit,
  onCancel,
}: {
  name: string;
  busy: boolean;
  onNameChange: (name: string) => void;
  onSubmit: (name: string) => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  const inputRef = useRef<HTMLInputElement>(null);

  // Focus the name field as the form appears (autoFocus would move focus on
  // load, which the a11y rules reject).
  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  return (
    <form
      className="flex items-center gap-1 px-3 pb-2"
      onSubmit={(e) => {
        e.preventDefault();
        const trimmed = name.trim();
        if (trimmed.length === 0 || busy) return;
        onSubmit(trimmed);
      }}
    >
      <input
        ref={inputRef}
        value={name}
        onChange={(e) => onNameChange(e.target.value)}
        placeholder={t("git.branchNamePlaceholder")}
        className={kx(
          "h-7 min-w-0 flex-1 rounded-md border border-line bg-control px-2",
          "font-code text-small text-fg-1 placeholder:font-sans placeholder:text-fg-3",
          "outline-none focus:border-accent-solid",
        )}
      />
      <Button size="md" variant="primary" type="submit" disabled={name.trim().length === 0 || busy}>
        {t("common.confirm")}
      </Button>
      <Button size="md" variant="ghost" onClick={onCancel}>
        {t("common.cancel")}
      </Button>
    </form>
  );
}

/** Inline dismissible error line under the header. */
function HeaderError({
  message,
  onDismiss,
}: {
  message: string;
  onDismiss: () => void;
}) {
  const { t } = useTranslation();
  return (
    <div
      role="alert"
      className="mx-3 mb-2 flex items-start gap-2 rounded-md bg-error-bg py-1 pr-1 pl-2"
    >
      <Icon name="error" size="inline" className="mt-px text-error" />
      <p className="min-w-0 flex-1 break-words text-small text-fg-1">{message}</p>
      <IconButton icon="close" size="sm" label={t("common.close")} onClick={onDismiss} />
    </div>
  );
}
