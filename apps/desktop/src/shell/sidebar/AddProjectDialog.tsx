import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState, type ComponentType, type FormEvent, type ReactNode, type SVGProps } from "react";
import { useTranslation } from "react-i18next";
import { relativeTime } from "@thock/i18n/relative-time";
import { ipc, type GithubRepo } from "@thock/ipc/ipc";
import { pickDirectories } from "@thock/ipc/platform";
import { SERVICE_LOGOS } from "@thock/mcp/features/mcp/service-logos";
import { PlainButton } from "@thock/ui/components/base/buttons/plain-button";
import Folder from "@thock/ui/icons/folder";
import FolderOpen from "@thock/ui/icons/folder-open";
import Link from "@thock/ui/icons/link";
import { kBase, kSlow } from "@thock/ui/kit/motion";
import { Button, Icon, IconButton, kx } from "@thock/ui/kit/primitives";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@thock/ui/shadcn/dialog";
import { focusWorkbenchComposer } from "@thock/workbench/session";
import { GhConfirm, useGhLogin } from "../views/tracker/GhLogin";
import { errorKey } from "../views/tracker/errors";
import { cloneSource, type CloneSource } from "./clone-source";
import { useCloning } from "./cloning";
import { PickList, type PickRow } from "./PickList";

type From = "github" | "link";
type Mark = ComponentType<SVGProps<SVGSVGElement>>;

const MOVE = "transition-[opacity,rotate,scale,translate] duration-(--k-dur-slow) ease-(--k-ease)";

const GithubMark: Mark = (props) => (
  <svg viewBox="0 0 24 24" fill="currentColor" {...props}>
    <path d={SERVICE_LOGOS.github} />
  </svg>
);

/** Opens while the pointer is on its tile. */
const FolderMark: Mark = ({ className, ...props }) => (
  <span className={kx("grid", className)}>
    <Folder {...props} className={kx(MOVE, "size-full [grid-area:1/1] group-hover:opacity-0")} />
    <FolderOpen {...props} className={kx(MOVE, "size-full opacity-0 [grid-area:1/1] group-hover:opacity-100")} />
  </span>
);

/**
 * Where a new project comes from: a folder of this computer, one of the user's
 * GitHub repositories, or the link of any other. Done once in a while, so it
 * has a window of its own and says what each way is.
 */
export function AddProjectDialog({ open, onClose, onFolder, onClone }: {
  open: boolean;
  onClose: () => void;
  /** Asks for the folder; false when none was chosen. */
  onFolder: () => Promise<boolean>;
  onClone: (source: CloneSource) => void;
}) {
  const { t } = useTranslation();
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent
        showCloseButton={false}
        overlayClassName="bg-black/70 p-4"
        className="flex max-h-full flex-col gap-0 overflow-hidden rounded-[22px] border-0 bg-panel-dialog p-1.5 sm:max-w-[680px]"
        // Not to the row that opened it: what comes next is written in the chat.
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          focusWorkbenchComposer();
        }}
      >
        <DialogTitle className="px-[18px] pt-[18px] text-hero font-semibold tracking-tight text-fg-1">{t("shell.addTitle")}</DialogTitle>
        <DialogDescription className="px-[18px] pt-1.5 text-ui text-fg-3">{t("shell.addAbout")}</DialogDescription>
        <IconButton icon="close" size="sm" label={t("common.close")} onClick={onClose} className="absolute top-3 right-3" />
        <Sources
          onFolder={() => void onFolder().then((done) => done && onClose())}
          onClone={(source) => {
            onClose();
            onClone(source);
          }}
        />
      </DialogContent>
    </Dialog>
  );
}

function Sources({ onFolder, onClone }: { onFolder: () => void; onClone: (source: CloneSource) => void }) {
  const { t } = useTranslation();
  const [from, setFrom] = useState<From>("github");
  const { folder, setFolder } = useCloning();
  return (
    <>
      <div className="mt-6 grid grid-cols-3">
        <Tile at={0} mark={FolderMark} name={t("shell.fromFolder")} about={t("shell.fromFolderAbout")} onClick={onFolder} />
        <Tile at={1} mark={GithubMark} turn="group-hover:scale-110" name="GitHub" about={t("shell.fromGithubAbout")} on={from === "github"} onClick={() => setFrom("github")} />
        <Tile at={2} mark={Link} turn="group-hover:-rotate-45" name={t("shell.fromLink")} about={t("shell.fromLinkAbout")} on={from === "link"} onClick={() => setFrom("link")} />
      </div>
      {/* One piece with the tile in use, also at its right corner. */}
      <div className={kx("flex h-[348px] min-h-0 flex-col overflow-hidden rounded-2xl bg-panel-sheet p-3 transition-[border-radius] duration-(--k-dur-slow)", from === "link" && "rounded-tr-none")}>
        <motion.div key={from} initial={{ opacity: 0, x: from === "link" ? 20 : -20 }} animate={{ opacity: 1, x: 0 }} transition={kSlow} className="flex min-h-0 flex-1 flex-col">
          {from === "github" ? <FromGithub onClone={onClone} /> : <FromLink onClone={onClone} />}
        </motion.div>
      </div>
      <PlainButton
        onClick={() => void pickDirectories(t("shell.cloneFolder")).then(([path]) => path && setFolder(path))}
        className="group flex h-10 min-w-0 cursor-pointer items-center gap-1.5 self-start rounded-[10px] px-[18px] text-ui text-panel-dim"
      >
        <span className="shrink-0">{t("shell.cloneInto")}</span>
        <span className="truncate text-fg-1">{folder}</span>
        <Icon name="edit" size="inline" className="shrink-0 opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100" />
      </PlainButton>
    </>
  );
}

/** Where the tile in use meets the sheet: a curve on each side, not a corner. */
const CURVE = "before:absolute before:right-full before:bottom-0 before:size-4 before:bg-[radial-gradient(circle_at_0_0,transparent_15.5px,var(--color-panel-sheet)_16px)] after:absolute after:bottom-0 after:left-full after:size-4 after:bg-[radial-gradient(circle_at_100%_0,transparent_15.5px,var(--color-panel-sheet)_16px)]";

/** One way in. The one in use is one piece with the sheet under it. */
function Tile({ at, mark: Mark, turn, name, about, on, onClick }: {
  at: number;
  mark: Mark;
  /** How the mark moves under the pointer. */
  turn?: string;
  name: string;
  about: string;
  on?: boolean;
  onClick: () => void;
}) {
  return (
    <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ ...kSlow, delay: 0.04 + at * 0.04 }} className="flex">
    <PlainButton
      aria-pressed={on}
      onClick={onClick}
      className={kx("group relative flex w-full cursor-pointer flex-col items-start px-[18px] pt-4 pb-4 text-left")}
    >
      {on && <motion.span aria-hidden layoutId="add-from" transition={kSlow} className={kx("absolute inset-0 rounded-t-2xl bg-panel-sheet", CURVE, at === 2 && "after:hidden")} />}
      <Mark aria-hidden className={kx("relative size-7 group-hover:text-fg-1", MOVE, turn, on ? "text-fg-1" : "text-fg-3")} />
      <span className={kx("relative mt-3.5 text-heading font-semibold transition-colors group-hover:text-fg-1", on ? "text-fg-1" : "text-fg-3")}>{name}</span>
      <span className="relative mt-0.5 text-small text-panel-dim">{about}</span>
    </PlainButton>
    </motion.div>
  );
}

function FromGithub({ onClone }: { onClone: (source: CloneSource) => void }) {
  const { t } = useTranslation();
  const login = useGhLogin(() => {});
  const [query, setQuery] = useState("");
  const [repos, setRepos] = useState<GithubRepo[] | null>(null);
  const [error, setError] = useState<string>();
  const allowed = login.gh?.enabled === true;
  // Read because the user opened this window, and never again on its own.
  useEffect(() => {
    if (!allowed) return;
    let away = false;
    ipc.githubRepos().then((all) => !away && setRepos(all), (e) => !away && setError(errorKey(e)));
    return () => {
      away = true;
    };
  }, [allowed]);

  if (login.offer) {
    return (
      <Middle>
        <GithubMark aria-hidden className="size-9 text-fg-3" />
        <p className="max-w-[300px] text-ui text-fg-3">{t("shell.connectAbout")}</p>
        <Button variant="primary" onClick={login.ask}>{t("shell.connectGithub")}</Button>
        <GhConfirm login={login} />
      </Middle>
    );
  }
  const q = query.trim().toLowerCase();
  const mine = (repos ?? []).filter((repo) => `${repo.owner}/${repo.name} ${repo.description ?? ""}`.toLowerCase().includes(q));
  // A link pasted here is understood too.
  const link = mine.length === 0 ? cloneSource(query) : null;
  const rows: PickRow[] = link
    ? [{ id: "link", label: link.name, detail: link.from, title: link.url, does: t("shell.clone"), act: () => onClone(link) }]
    : mine.map(({ owner, name, description, private: closed, updatedAt }) => ({
        id: `${owner}/${name}`,
        label: name,
        detail: [owner, description].filter(Boolean).join(" · "),
        sign: closed ? { icon: "locked", label: t("shell.privateRepo") } : undefined,
        hint: updatedAt ? relativeTime(Date.parse(updatedAt)) : undefined,
        does: t("shell.clone"),
        act: () => onClone({ url: `https://github.com/${owner}/${name}`, name, from: `github.com/${owner}` }),
      }));
  return (
    <PickList
      name="add-project"
      label={t("shell.fromGithubAbout")}
      mark="install"
      rows={rows}
      fill
      reading={!repos && !error ? t("shell.readingGithub") : undefined}
      empty={error ? t(error) : (repos && rows.length === 0 ? t("shell.noRepoFound") : undefined)}
      field={{ label: t("shell.searchRepos"), value: query, onChange: setQuery }}
    />
  );
}

function FromLink({ onClone }: { onClone: (source: CloneSource) => void }) {
  const { t } = useTranslation();
  const input = useRef<HTMLInputElement>(null);
  const [text, setText] = useState("");
  const source = cloneSource(text);
  useEffect(() => input.current?.focus({ preventScroll: true }), []);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (source) onClone(source);
  };
  return (
    <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
      <label className="flex h-12 shrink-0 items-center gap-2.5 rounded-xl bg-fg-1/[0.05] px-3.5">
        <Link aria-hidden className="size-4 shrink-0 text-panel-dim" />
        <input
          ref={input}
          aria-label={t("shell.pasteLink")}
          placeholder={t("shell.pasteLink")}
          value={text}
          autoComplete="off"
          spellCheck={false}
          onChange={(event) => setText(event.target.value)}
          className="h-full w-full min-w-0 bg-transparent text-read text-fg-1 outline-none placeholder:text-panel-dim"
        />
      </label>
      <Middle>
        <AnimatePresence mode="wait" initial={false}>
        {source ? (
          <motion.div key="found" initial={{ opacity: 0, y: 8, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0 }} transition={kSlow} className="flex max-w-full flex-col items-center">
            <Icon name="projectGit" className="size-9 text-fg-3" />
            <p className="mt-4 max-w-full truncate text-headline font-semibold text-fg-1">{source.name}</p>
            <p className="mt-1 mb-5 max-w-full truncate text-ui text-fg-3">{source.from}</p>
            <Button type="submit" variant="primary" icon="install">{t("shell.clone")}</Button>
          </motion.div>
        ) : (
          <motion.p key="none" role="status" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={kBase} className="max-w-[320px] text-ui text-panel-dim">{t(text.trim() ? "shell.notALink" : "shell.linkKinds")}</motion.p>
        )}
        </AnimatePresence>
      </Middle>
    </form>
  );
}

function Middle({ children }: { children: ReactNode }) {
  return <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-4 text-center">{children}</div>;
}
