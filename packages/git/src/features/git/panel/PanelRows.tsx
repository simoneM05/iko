import { memo, useEffect, useState, type MouseEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import ArrowUp from "lucide-react/dist/esm/icons/arrow-up";
import AtSign from "lucide-react/dist/esm/icons/at-sign";
import Check from "lucide-react/dist/esm/icons/check";
import Copy from "lucide-react/dist/esm/icons/copy";
import Folder from "lucide-react/dist/esm/icons/folder";
import FolderOpen from "lucide-react/dist/esm/icons/folder-open";
import GitBranch from "lucide-react/dist/esm/icons/git-branch";
import Minus from "lucide-react/dist/esm/icons/minus";
import Tag from "lucide-react/dist/esm/icons/tag";
import Undo2 from "lucide-react/dist/esm/icons/undo-2";
import type { CommitInfo, CommitRef, GitFileEntry } from "@thock/ipc";
import { relativeTime } from "@thock/i18n/relative-time";
import { PlainButton } from "@thock/ui/components/base/buttons/plain-button";
import { ToolButton } from "@thock/ui/components/base/buttons/tool-button";
import { kx } from "@thock/ui/kit/primitives";
import { isDeleted, type ChangedFile } from "../changed-files";
import { AuthorAvatar } from "./AuthorAvatar";
import { ROW_LEFT } from "./rail";
import { sumLines, type PanelRow } from "./rows";
import { StatusLetter, Stats } from "./Stats";

/** What the rows can ask for. One object that never changes, so a row is
 *  drawn again only when what it shows does. */
export interface RowActions {
  include: (paths: string[]) => void;
  discard: (paths: string[]) => void;
  /** Opens the diff of its group at this file. */
  openChange: (path: string) => void;
  openCommitFile: (commit: CommitInfo, path: string) => void;
  toggleFolder: (row: Extract<PanelRow, { kind: "folder" }>) => void;
  toggleCommit: (id: string) => void;
  passFile: (path: string, from: Element) => void;
  copyHash: (id: string) => Promise<boolean>;
  branchFrom: (commit: CommitInfo) => void;
  fileMenu: (event: MouseEvent<HTMLElement>, file: GitFileEntry) => void;
  commitMenu: (event: MouseEvent<HTMLElement>, commit: CommitInfo) => void;
}

const BOX = "group absolute inset-y-0 right-0 rounded-[9px] pr-2 transition-colors duration-(--k-dur-instant) hover:bg-(--k-glass-hover)";
const ROW = `${BOX} flex items-center`;
/** Shown in the place of the counts while the row is pointed at or in focus. */
const ON_HOVER = "hidden group-hover:flex group-has-[:focus-visible]:flex";
const OFF_HOVER = "group-hover:hidden group-has-[:focus-visible]:hidden";

/** What the next commit takes: its mark, a check while the row is pointed at,
 *  an empty ring once it is out. */
function IncludeMark({ state, name, onToggle, children }: { state: "all" | "some" | "none"; name: string; onToggle: () => void; children: ReactNode }) {
  const { t } = useTranslation();
  const Sign = state === "some" ? Minus : Check;
  return (
    <PlainButton
      role="checkbox"
      aria-checked={state === "some" ? "mixed" : state === "all"}
      aria-label={name}
      title={t(state === "all" ? "gitPanel.exclude" : "gitPanel.include")}
      onClick={onToggle}
      className="grid h-full w-6 shrink-0 place-items-center"
    >
      {state === "none" ? (
        <span aria-hidden className="size-4 rounded-full shadow-[inset_0_0_0_1.5px_var(--k-ring-track)]" />
      ) : (
        <>
          <span className={kx("flex", OFF_HOVER)}>{children}</span>
          <span aria-hidden className={kx("size-4 items-center justify-center rounded-full bg-foreground text-background", ON_HOVER)}>
            <Sign className="size-3" strokeWidth={2.6} />
          </span>
        </>
      )}
    </PlainButton>
  );
}

function RowName({ name, folder, status, dim }: { name: string; folder?: string; status: string; dim?: boolean }) {
  return (
    <>
      <span className={kx("truncate", (dim || isDeleted(status)) && "text-muted-foreground", isDeleted(status) && "line-through")}>{name}</span>
      {folder && <span className="min-w-0 shrink-[3] truncate text-[12.5px] text-muted-foreground">{folder}</span>}
    </>
  );
}

export const FolderRow = memo(function FolderRow({ row, state, actions, busy }: {
  row: Extract<PanelRow, { kind: "folder" }>;
  state: "all" | "some" | "none";
  actions: RowActions;
  busy: boolean;
}) {
  const { t } = useTranslation();
  const name = row.name || t("gitPanel.otherFiles");
  const FolderIcon = row.open ? FolderOpen : Folder;
  const discardable = row.files.filter((file) => file.inWorktree).map((file) => file.path);
  return (
    <div className={ROW} style={{ left: ROW_LEFT, paddingLeft: 6 + row.depth * 16 }}>
      <IncludeMark state={state} name={name} onToggle={() => actions.include(row.files.map((file) => file.path))}>
        <FolderIcon aria-hidden className="size-4 text-muted-foreground" />
      </IncludeMark>
      <PlainButton
        aria-expanded={row.open}
        aria-label={t(row.open ? "git.collapseFolder" : "git.expandFolder", { name })}
        title={row.path || undefined}
        onClick={() => actions.toggleFolder(row)}
        className="flex h-full min-w-0 flex-1 items-center pl-1.5 text-left"
      >
        <span className="truncate">{name}</span>
      </PlainButton>
      {!row.open && <Stats {...sumLines(row.files)} className={discardable.length > 0 ? OFF_HOVER : undefined} />}
      {discardable.length > 0 && (
        <span className={ON_HOVER}>
          <DiscardButton busy={busy} onClick={() => actions.discard(discardable)} />
        </span>
      )}
    </div>
  );
});

function DiscardButton({ busy, onClick }: { busy: boolean; onClick: () => void }) {
  const { t } = useTranslation();
  return (
    <ToolButton size="sm" aria-label={t("git.discard")} title={t("git.discard")} disabled={busy} onClick={onClick}>
      <Undo2 aria-hidden className="size-3.5" />
    </ToolButton>
  );
}

function PassButton({ onPass }: { onPass: (from: Element) => void }) {
  const { t } = useTranslation();
  return (
    <ToolButton size="sm" aria-label={t("handoff.pass")} title={t("handoff.pass")} onClick={(event) => onPass(event.currentTarget)}>
      <AtSign aria-hidden className="size-3.5" />
    </ToolButton>
  );
}

export const ChangeRow = memo(function ChangeRow({ file, name, folder, depth, included, reading, actions, busy }: {
  file: ChangedFile;
  name: string;
  folder?: string;
  depth: number;
  included: boolean;
  /** The diff beside the list is on it. */
  reading: boolean;
  actions: RowActions;
  busy: boolean;
}) {
  return (
    <div
      className={kx(ROW, reading && "bg-(--k-glass-selected)")}
      style={{ left: ROW_LEFT, paddingLeft: 6 + depth * 16 }}
      onContextMenu={(event) => actions.fileMenu(event, file)}
    >
      <IncludeMark state={included ? "all" : "none"} name={file.path} onToggle={() => actions.include([file.path])}>
        <StatusLetter status={file.status} untracked={file.untracked} />
      </IncludeMark>
      <PlainButton
        aria-current={reading || undefined}
        title={file.path}
        onClick={() => actions.openChange(file.path)}
        className="flex h-full min-w-0 flex-1 items-center gap-2 pl-1.5 text-left"
      >
        <RowName name={name} folder={folder} status={file.status} dim={!included} />
      </PlainButton>
      <Stats additions={file.additions} deletions={file.deletions} className={OFF_HOVER} />
      <span className={kx("shrink-0 items-center", ON_HOVER)}>
        {!isDeleted(file.status) && <PassButton onPass={(from) => actions.passFile(file.path, from)} />}
        {file.inWorktree && <DiscardButton busy={busy} onClick={() => actions.discard([file.path])} />}
      </span>
    </div>
  );
});

export const CommitFileRow = memo(function CommitFileRow({ commit, file, name, folder, reading, actions }: {
  commit: CommitInfo;
  file: GitFileEntry;
  name: string;
  folder?: string;
  reading: boolean;
  actions: RowActions;
}) {
  return (
    <div className={kx(ROW, reading && "bg-(--k-glass-selected)")} style={{ left: ROW_LEFT, paddingLeft: 6 }}>
      <span className="grid w-6 shrink-0 place-items-center"><StatusLetter status={file.status} /></span>
      <PlainButton
        aria-current={reading || undefined}
        title={file.path}
        onClick={() => actions.openCommitFile(commit, file.path)}
        className="flex h-full min-w-0 flex-1 items-center gap-2 pl-1.5 text-left"
      >
        <RowName name={name} folder={folder} status={file.status} />
      </PlainButton>
      <Stats additions={file.additions} deletions={file.deletions} className={isDeleted(file.status) ? undefined : OFF_HOVER} />
      {!isDeleted(file.status) && (
        <span className={ON_HOVER}>
          <PassButton onPass={(from) => actions.passFile(file.path, from)} />
        </span>
      )}
    </div>
  );
});

function RefChip({ of }: { of: CommitRef }) {
  return (
    <span
      title={of.name}
      className={kx(
        "flex h-5 max-w-36 shrink-0 items-center gap-1 rounded-md px-1.5 text-[12px]",
        of.kind === "head" ? "bg-[#ff8a4c]/18 text-[#9c4310] dark:bg-[#ff8a4c]/14 dark:text-[#ffb08a]" : "bg-(--k-glass-hover) text-muted-foreground",
      )}
    >
      {of.kind === "tag" && <Tag aria-hidden className="size-3 shrink-0" />}
      <span className="truncate">{of.name}</span>
    </span>
  );
}

const MAX_CHIPS = 2;

export const CommitRow = memo(function CommitRow({ commit, open, actions, busy }: { commit: CommitInfo; open: boolean; actions: RowActions; busy: boolean }) {
  const { t } = useTranslation();
  const title = commit.summary || t("git.noMessage");
  const hidden = commit.refs.slice(MAX_CHIPS);
  return (
    <div className={BOX} style={{ left: ROW_LEFT }} onContextMenu={(event) => actions.commitMenu(event, commit)}>
      {/* The whole row unfolds it; what can be pressed on its own lies above. */}
      <PlainButton aria-expanded={open} aria-label={title} onClick={() => actions.toggleCommit(commit.id)} className="absolute inset-0 rounded-[9px]" />
      <div className="pointer-events-none relative pt-[7px] pl-2.5">
        <div className="flex h-5 items-center gap-1.5">
          <span title={title} className={kx("min-w-0 flex-1 truncate", commit.parents.length > 1 && "text-muted-foreground")}>{title}</span>
          {commit.refs.slice(0, MAX_CHIPS).map((of) => <RefChip key={`${of.kind}:${of.name}`} of={of} />)}
          {hidden.length > 0 && <span title={hidden.map((of) => of.name).join(", ")} className="k-tnum text-[12px] text-muted-foreground">+{hidden.length}</span>}
        </div>
        <div className="flex h-5 items-center gap-[7px] text-[12.5px] text-muted-foreground">
          <AuthorAvatar name={commit.author} email={commit.email} />
          <span className="truncate">{commit.author}</span>
          <HashButton id={commit.id} onCopy={actions.copyHash} />
          {commit.unpushed && <ArrowUp aria-label={t("git.unpushed")} className="size-3 shrink-0" />}
          <span className={kx("k-tnum ml-auto shrink-0", OFF_HOVER)} title={new Date(commit.authoredAt).toLocaleString()}>{relativeTime(commit.authoredAt)}</span>
          <span className={kx("pointer-events-auto ml-auto shrink-0", ON_HOVER)}>
            <ToolButton size="xs" aria-label={t("git.branchFromHere")} title={t("git.branchFromHere")} disabled={busy} onClick={() => actions.branchFrom(commit)}>
              <GitBranch aria-hidden className="size-3.5" />
            </ToolButton>
          </span>
        </div>
      </div>
    </div>
  );
});

const COPIED_MS = 1200;

function HashButton({ id, onCopy }: { id: string; onCopy: (id: string) => Promise<boolean> }) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), COPIED_MS);
    return () => clearTimeout(timer);
  }, [copied]);
  const Sign = copied ? Check : Copy;
  return (
    <PlainButton
      aria-label={`${t("git.copyId")} ${id.slice(0, 7)}`}
      title={t("git.copyId")}
      onClick={() => void onCopy(id).then(setCopied)}
      className="pointer-events-auto ml-2 flex h-5 shrink-0 items-center gap-1 rounded px-1 font-code text-[12px] hover:bg-(--k-glass-hover) hover:text-foreground"
    >
      {id.slice(0, 7)}
      <Sign aria-hidden className={kx("size-3", !copied && "invisible group-hover:visible group-has-[:focus-visible]:visible")} />
    </PlainButton>
  );
}
