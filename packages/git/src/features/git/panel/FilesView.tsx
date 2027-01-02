import { useMemo, useState, type CSSProperties, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { CommitInfo } from "@thock/ipc";
import { copyText } from "@thock/ipc/clipboard";
import { errorText } from "@thock/ipc/errors";
import { joinPath } from "@thock/files/features/files/store";
import Copy from "@thock/ui/icons/copy";
import History from "@thock/ui/icons/history";
import { PlainButton } from "@thock/ui/components/base/buttons/plain-button";
import { openMenu } from "@thock/ui/components/menu-host";
import { IconButton, kx } from "@thock/ui/kit/primitives";
import { TreeChevron } from "@thock/ui/kit/tree";
import { passToAgent } from "@thock/workbench/handoff";
import { reportActionError } from "@thock/workbench/session";
import { isDeleted } from "../changed-files";
import { ChangesFileContextMenu, useChangesFileMenu } from "../ChangesFileContextMenu";
import { CommitHash } from "./CommitHash";
import { DiffColumn, useFileActions, type DiffFile } from "./DiffColumn";
import { FileIcon } from "./FileIcon";
import { IncludeBox, includedState } from "./IncludeBox";
import { moveWithArrows } from "./move-with-arrows";
import { LABEL, NAME } from "./page-rows";
import { Stats } from "./Stats";
import { useWindow } from "./window-state";

const run = (_: string, action: () => Promise<unknown>) => void action().catch((error: unknown) => reportActionError(errorText(error)));
const nothing = () => undefined;
const NONE: ReadonlySet<string> = new Set();

/** The band says which lines changed; the words that did stand out on it. */
const LIGHT = {
  "--k-diff-add": "color-mix(in srgb, var(--k-diff-add-mark) 9%, transparent)", "--k-diff-add-word": "color-mix(in srgb, var(--k-diff-add-mark) 28%, transparent)",
  "--k-diff-del": "color-mix(in srgb, var(--k-diff-del-mark) 9%, transparent)", "--k-diff-del-word": "color-mix(in srgb, var(--k-diff-del-mark) 30%, transparent)",
} as CSSProperties;

/** Which commit it is, who made it and when. */
export function CommitFacts({ commit }: { commit: CommitInfo }) {
  const { i18n } = useTranslation();
  return (
    <>
      <CommitHash id={commit.id} />
      <span className="min-w-0 truncate">{`${commit.author}, ${new Date(commit.authoredAt).toLocaleString(i18n.language, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}`}</span>
    </>
  );
}

/** The message of a commit under its first line. */
export const CommitBody = ({ text }: { text: string }) => (
  <p className="k-thin-scroll mt-1 max-h-24 max-w-[80ch] overflow-y-auto text-ui leading-5 break-words whitespace-pre-wrap text-fg-2 select-text">{text}</p>
);

/** The choice of what the next commit takes, on files not in one yet. */
export interface Choice {
  included: ReadonlySet<string>;
  onInclude: (path: string) => void;
  onAll: () => void;
  onDiscard: (path: string) => void;
  busy: boolean;
}

export interface FileGroup {
  id: string;
  title?: string;
  /** What `aside` is, over its files. */
  head?: ReactNode;
  files: DiffFile[];
  /** New when the diffs have to be read again. */
  epoch: unknown;
  /** Only for files not in a commit. */
  choice?: Choice;
}

export interface FilesViewProps {
  path: string;
  groups: readonly FileGroup[];
  /** Instead of the files, when there are none. */
  empty: { text: string; error?: boolean };
  /** The file to start from; the first one if it is not said. */
  first?: string;
  /** Read in the place of the groups, which stay where they are: what it is,
   *  its files, and the one chosen. */
  aside?: FileGroup;
  /** One of the groups was pressed, with `aside` open. */
  onLeave?: () => void;
  /** Over and under the names. */
  top?: ReactNode;
  bottom?: ReactNode;
  onHistory: (path: string) => void;
}

const nameOf = (path: string) => path.slice(path.lastIndexOf("/") + 1);
const folderOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf("/")));
/** The files are already in the order of their folders. */
const byFolder = (files: readonly DiffFile[]) => {
  const all = new Map<string, DiffFile[]>();
  for (const file of files) {
    const folder = folderOf(file.entry.path);
    all.set(folder, [...(all.get(folder) ?? []), file]);
  }
  return [...all];
};
const keyOf = (group: FileGroup, file: DiffFile) => `${group.id} ${file.entry.path}`;

/** The files that changed on the left and, beside them, the one chosen. With
 *  the list closed, all of them one after the other. */
export function FilesView({ path, groups, empty, first, aside, onLeave, top, bottom, onHistory }: FilesViewProps) {
  const { t } = useTranslation();
  const [picked, setPicked] = useState<string | null>(null);
  const [closed, setClosed] = useState<readonly string[]>([]);
  const list = useWindow((s) => s.list);
  const shown = groups.filter(({ files }) => files.length > 0);
  const all = (aside ? [aside] : shown).flatMap((group) => group.files.map((file) => ({ key: keyOf(group, file), group, file })));
  // The one chosen can be gone, as after a commit.
  const open = all.find(({ key }) => key === picked) ?? all.find(({ file }) => file.entry.path === first) ?? all[0];
  const changesMenu = useChangesFileMenu(path, true);
  const menu = (event: MouseEvent<HTMLElement>, group: FileGroup, { entry }: DiffFile) => {
    // What can be done to a file is about the one on disk.
    if (group.choice) return changesMenu.openMenu(event, entry);
    openMenu(event, entry.path, [
      { id: "history", label: t("gitPanel.fileHistory"), icon: <History aria-hidden className="size-4" />, onSelect: () => onHistory(entry.path) },
      { id: "copy", label: t("files.copyPath"), icon: <Copy aria-hidden className="size-4" />, onSelect: () => void copyText(entry.path) },
    ]);
  };
  const row = (group: FileGroup, file: DiffFile, inside = false) => (
    <FileRow key={file.entry.path} file={file} inside={inside} opened={open !== undefined && open.key === keyOf(group, file)} choice={group.choice}
      onOpen={() => {
        setPicked(keyOf(group, file));
        if (group !== aside) onLeave?.();
      }} onMenu={(event) => menu(event, group, file)} />
  );
  const rows = (group: FileGroup) => (
    <ul>
      {byFolder(group.files).map(([folder, files]) => {
        if (folder === "") return files.map((file) => row(group, file));
        const key = `${group.id} ${folder}`;
        const unfolded = !closed.includes(key);
        return (
          <li key={folder}>
            <FolderRow path={folder} files={files} open={unfolded} choice={group.choice} onToggle={() => setClosed(unfolded ? [...closed, key] : closed.filter((each) => each !== key))} />
            {unfolded && <ul>{files.map((file) => row(group, file, true))}</ul>}
          </li>
        );
      })}
    </ul>
  );
  /** The arrows open the files they meet, and do not close the folders. */
  const withArrows = (event: KeyboardEvent<HTMLElement>) => moveWithArrows(event, (each) => !each.hasAttribute("aria-expanded"));
  return (
    <div className="flex min-h-0 min-w-0 flex-1 @max-[620px]:flex-col">
      {list && <div className="k-fade flex w-[290px] shrink-0 flex-col border-r border-line-subtle @max-[820px]:w-[230px] @max-[620px]:max-h-[48%] @max-[620px]:w-full @max-[620px]:border-r-0 @max-[620px]:border-b">
        {top}
        {(shown.length > 0 || !bottom) && <div onKeyDown={withArrows} className="k-thin-scroll min-h-0 flex-1 overflow-y-auto p-2">
          {shown.map((group) => (
            <section key={group.id} aria-label={group.title} className="not-first:mt-4">
              {group.title && (
                <h3 className={kx("flex h-8 items-center", LABEL)}>
                  <span className="pl-2">{group.title}</span>
                  <span className="k-tnum ml-2 font-normal text-[12.5px] text-fg-3">{group.files.length}</span>
                  {group.choice && <span className="ml-auto flex h-full"><IncludeBox state={includedState(group.files.map(({ entry }) => entry.path), group.choice.included)} name={group.title} onToggle={group.choice.onAll} /></span>}
                </h3>
              )}
              {rows(group)}
            </section>
          ))}
        </div>}
        {bottom}
      </div>}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        {aside && list && (
          <div className="flex max-h-[45%] shrink-0 flex-col border-b border-line-subtle">
            {aside.head}
            {aside.files.length > 1 && <div onKeyDown={withArrows} className="k-thin-scroll min-h-0 overflow-y-auto px-2 pb-2">{rows(aside)}</div>}
          </div>
        )}
        {open && !list ? (
          <AllFiles path={path} groups={aside ? [aside] : shown} start={open.key} onMenu={menu} />
        ) : open ? (
          <OneFile key={open.key} path={path} file={open.file} group={open.group} onMenu={(event) => menu(event, open.group, open.file)} />
        ) : (
          <p role={empty.error ? "alert" : undefined} className={kx("m-auto px-6 text-center text-ui", empty.error ? "text-error" : "text-fg-3")}>{empty.text}</p>
        )}
      </div>
      {changesMenu.menu && <ChangesFileContextMenu menu={changesMenu.menu} run={run} onHistory={onHistory} onClose={changesMenu.closeMenu} />}
    </div>
  );
}

/** A folder closes over its files; its box is theirs. */
function FolderRow({ path, files, open, choice, onToggle }: { path: string; files: readonly DiffFile[]; open: boolean; choice?: Choice; onToggle: () => void }) {
  const { t } = useTranslation();
  const paths = files.map(({ entry }) => entry.path);
  const state = choice ? includedState(paths, choice.included) : "none";
  return (
    <div className="flex h-8 items-center rounded-[9px] hover:bg-hover" onContextMenu={(event) => openMenu(event, path, [{ id: "copy", label: t("files.copyPath"), icon: <Copy aria-hidden className="size-4" />, onSelect: () => void copyText(path) }])}>
      <PlainButton data-git-row aria-expanded={open} title={path} onClick={onToggle} className={kx(NAME, "flex h-full min-w-0 flex-1 cursor-pointer items-center gap-1 pl-1.5 text-left text-fg-3", !choice && "pr-2")}>
        <span className="flex w-4 shrink-0 justify-center"><TreeChevron open={open} /></span>
        <span className="min-w-0 truncate">{path}</span>
        {!open && <span className="k-tnum ml-auto text-[12.5px]">{files.length}</span>}
      </PlainButton>
      {choice && <IncludeBox state={state} name={path} onToggle={() => { for (const each of paths) if (choice.included.has(each) === (state === "all")) choice.onInclude(each); }} />}
    </div>
  );
}

/** One file on one line: its name and how much of it changed. One `inside` a
 *  folder starts under the name of it; the boxes are at the end of the rows,
 *  so nothing stands between the two. */
function FileRow({ file: { entry }, inside, opened, choice, onOpen, onMenu }: { file: DiffFile; inside: boolean; opened: boolean; choice?: Choice; onOpen: () => void; onMenu: (event: MouseEvent<HTMLElement>) => void }) {
  const taken = !choice || choice.included.has(entry.path);
  return (
    <li onContextMenu={onMenu} className={kx("flex h-8 items-center rounded-[9px]", opened ? "bg-fg-1/10" : "hover:bg-hover")}>
      <PlainButton data-git-row data-file aria-current={opened || undefined} title={entry.path} onClick={onOpen}
        className={kx("flex h-full min-w-0 flex-1 cursor-pointer items-center gap-2 text-left text-ui", inside ? "pl-[26px]" : "pl-2", !choice && "pr-2")}>
        <FileIcon path={entry.path} />
        <span className={kx("min-w-0 flex-1 truncate text-fg-1", NAME, isDeleted(entry.status) && "line-through")}>{nameOf(entry.path)}</span>
        <Stats additions={entry.additions} deletions={entry.deletions} />
      </PlainButton>
      {choice && <IncludeBox state={taken ? "all" : "none"} name={entry.path} onToggle={() => choice.onInclude(entry.path)} />}
    </li>
  );
}

/** The file being read, as large as the window lets it be. */
function OneFile({ path, file, group: { choice, epoch }, onMenu }: { path: string; file: DiffFile; group: FileGroup; onMenu: (event: MouseEvent<HTMLElement>) => void }) {
  const { t } = useTranslation();
  const { entry } = file;
  const gone = isDeleted(entry.status);
  const pass = (name: string, from: Element) => passToAgent({ kind: "file", path: joinPath(path, name) }, from);
  const actions = useFileActions({ toggleFold: nothing, include: nothing, discard: nothing, pass, menu: onMenu });
  const files = useMemo(() => [file], [file]);
  return (
    <section aria-label={entry.path} style={LIGHT} className="flex min-h-0 min-w-0 flex-1 flex-col">
      <header onContextMenu={onMenu} className="flex h-12 shrink-0 items-center gap-2 border-b border-line-subtle pr-3 pl-4">
        <FileIcon path={entry.path} />
        <h3 className={kx("max-w-[60%] shrink-0 truncate text-fg-1 select-text", NAME, gone && "line-through")}>{nameOf(entry.path)}</h3>
        <span className="min-w-0 truncate text-[12.5px] text-fg-3 select-text">{folderOf(entry.path)}</span>
        <Stats additions={entry.additions} deletions={entry.deletions} className="ml-auto pl-2" />
        <span className="flex shrink-0 items-center">
          {!gone && <IconButton icon="mention" size="sm" label={t("handoff.pass")} onClick={(event) => pass(entry.path, event.currentTarget)} />}
          {choice && file.discardable && <IconButton icon="discard" size="sm" label={t("git.discard")} disabled={choice.busy} onClick={() => choice.onDiscard(entry.path)} />}
        </span>
      </header>
      <DiffColumn repoPath={path} head={null} files={files} epoch={epoch} folded={NONE} included={null} busy={false} actions={actions} bare />
    </section>
  );
}

/** Every file with its diff, one after the other, each closed by its name. */
function AllFiles({ path, groups, start, onMenu }: {
  path: string;
  /** At most two: not in a commit yet, and in one. */
  groups: readonly FileGroup[];
  /** The one that was being read. */
  start: string;
  onMenu: (event: MouseEvent<HTMLElement>, group: FileGroup, file: DiffFile) => void;
}) {
  const [folded, setFolded] = useState<ReadonlySet<string>>(NONE);
  const [one, two] = groups;
  const files = useMemo(() => [one, two].flatMap((group) => group?.files.map((file, at): DiffFile => ({
    ...file,
    made: !group.choice,
    title: at === 0 ? group.title : undefined,
    source: { ...file.source, slot: keyOf(group, file) },
  })) ?? []), [one?.id, one?.files, one?.title, two?.files, two?.title]);
  const epoch = useMemo(() => ({}), [one?.epoch, two?.epoch]);
  const choice = groups.find((group) => group.choice)?.choice;
  const [target] = useState({ path: start });
  const actions = useFileActions({
    toggleFold: (slot) => setFolded((old) => {
      const next = new Set(old);
      if (!next.delete(slot)) next.add(slot);
      return next;
    }),
    include: (name) => choice?.onInclude(name),
    discard: (name) => choice?.onDiscard(name),
    pass: (name, from) => passToAgent({ kind: "file", path: joinPath(path, name) }, from),
    menu: (event, entry) => {
      const group = groups.find((each) => each.files.some((file) => file.entry === entry));
      const file = group?.files.find((each) => each.entry === entry);
      if (group && file) onMenu(event, group, file);
    },
  });
  return (
    <div style={LIGHT} className="k-fade flex min-h-0 min-w-0 flex-1 flex-col">
      <DiffColumn repoPath={path} head={one?.head} files={files} epoch={epoch} folded={folded} included={choice?.included ?? null} busy={choice?.busy ?? false} actions={actions} target={target} />
    </div>
  );
}
