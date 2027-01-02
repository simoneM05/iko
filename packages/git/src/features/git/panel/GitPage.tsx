import { AnimatePresence, LayoutGroup, motion, MotionConfig } from "motion/react";
import { useMemo, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { relativeTime } from "@thock/i18n/relative-time";
import { ActionFeedbackIcon, useActionFeedback } from "@thock/ui/components/base/action-feedback";
import { EngineIcon } from "@thock/ui/components/foundations/icons/engine-icon";
import { openMenu } from "@thock/ui/components/menu-host";
import RefreshCw from "@thock/ui/icons/refresh-cw";
import { Item, ItemFact } from "@thock/ui/kit/item";
import { kEase } from "@thock/ui/kit/motion";
import { Icon, IconButton } from "@thock/ui/kit/primitives";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@thock/ui/shadcn/dropdown-menu";
import type { ProjectPlace } from "@thock/workbench/project-places";
import { changedFiles } from "../changed-files";
import { NotRepoState } from "../NotRepoState";
import { StatusErrorState } from "../StatusErrorState";
import { useGitStore } from "../store";
import { under } from "./commands";
import { GitShelf } from "./GitShelf";
import { moveWithArrows } from "./move-with-arrows";
import { branchKey, useDoing, useFollow, useLanded } from "./moves";
import { isQuiet, nextStep, STEP_ICON, STEPS, type Step } from "./next-step";
import { Group, LineRow, Row, Spinner } from "./page-rows";
import { Merged, OtherRow } from "./quiet-groups";
import { readingKey, stopReading, useReading, type Reading } from "./reading";
import { branchParts, type BranchParts, type LocalBranch } from "./repo-model";
import { Stats } from "./Stats";
import { sumLines } from "./sum-lines";
import { useRepository, type Repository } from "./use-repository";
import type { Work } from "./work";

const NO_WORKS: readonly Work[] = [];
/** How many branches of a group that needs nothing show before "show more". */
const REST = 5;

export interface ShownRepo {
  /** The name of the project. */
  project: string;
  data: Repository;
}

interface GitPageProps {
  places: readonly ProjectPlace[];
  works?: readonly Work[];
  onRead: (what: Reading) => void;
}

/** Git of every project in one list, in the place of the chats and made as
 *  theirs: each branch is a row, under what it needs next. */
export function GitPage({ places, works = NO_WORKS, onRead }: GitPageProps) {
  const projects = useMemo(() => places.filter((place) => !place.worktree && !place.missing), [places]);
  return (
    <Gather projects={projects} places={places} works={works}>
      {(repos) => <Page repos={repos} onRead={onRead} />}
    </Gather>
  );
}

const NONE: readonly ShownRepo[] = [];

/** Reads the projects, one for each level: how many they are can change, and a
 *  hook cannot be called in a loop. */
function Gather({ projects, places, works, before = NONE, children }: {
  projects: readonly ProjectPlace[];
  places: readonly ProjectPlace[];
  works: readonly Work[];
  before?: readonly ShownRepo[];
  children: (repos: readonly ShownRepo[]) => ReactNode;
}) {
  const [first, ...rest] = projects;
  if (!first) return <>{children(before)}</>;
  return <One key={first.path} place={first} rest={rest} places={places} works={works} before={before}>{children}</One>;
}

function One({ place, rest, places, works, before, children }: {
  place: ProjectPlace;
  rest: readonly ProjectPlace[];
  places: readonly ProjectPlace[];
  works: readonly Work[];
  before: readonly ShownRepo[];
  children: (repos: readonly ShownRepo[]) => ReactNode;
}) {
  // The folder of the project and its worktrees.
  const paths = [place.path, ...places.filter((each) => each.project === place.path && each.path !== place.path && !each.missing).map((each) => each.path)].join("\n");
  const folders = useMemo(() => paths.split("\n"), [paths]);
  const mine = useMemo(() => works.filter((work) => folders.includes(work.path)), [works, folders]);
  const data = useRepository(place.path, folders, mine);
  return (
    <>
      <Gather projects={rest} places={places} works={works} before={[...before, { project: place.name, data }]}>{children}</Gather>
      {data.commands.dialogs}
    </>
  );
}

function Page({ repos, onRead }: { repos: readonly ShownRepo[]; onRead: (what: Reading) => void }) {
  const { t } = useTranslation();
  const now = useReading((s) => s.now);
  // "" = all the projects.
  const [scope, setScope] = useState("");
  const inside = repos.find(({ data }) => data.home === scope);
  const usable = (inside ? [inside] : repos).filter(({ data }) => data.ready && !data.notRepo && !data.error);
  const busy = usable.some(({ data }) => data.commands.busy);
  const fetching = useActionFeedback({ spin: true });
  const fetchAll = () => {
    let failed = false;
    void fetching.start(async () => {
      failed = (await Promise.all(usable.map(({ data }) => data.commands.fetchAll()))).includes(false);
    }, () => failed);
  };
  const open = (what: Reading) => {
    const same = now !== null && readingKey(now) === readingKey(what) && !(what.kind === "changes" && now.kind === "changes" && what.file !== now.file);
    if (same) stopReading();
    else onRead(what);
  };
  const choose = (home: string) => {
    if (now && home && now.repo.home !== home) stopReading();
    setScope(home);
  };
  const newBranch = ({ data }: ShownRepo) => {
    const tip = data.model.branches[0]?.tip;
    if (tip) data.commands.newBranch(tip);
  };
  // In a list of more projects the one to branch has to be said first.
  const startBranch = (event: MouseEvent<HTMLElement>) => usable.length === 1
    ? newBranch(usable[0])
    : openMenu(under(event), t("git.newBranch"), usable.map((one) => ({ id: one.data.home, label: one.project, icon: <Icon name="project" size="inline" />, onSelect: () => newBranch(one) })));
  return (
    <section aria-label={t("gitPanel.title")} className="flex h-full min-h-0 flex-col px-2 pt-2" onKeyDown={(event) => moveWithArrows(event, (row) => now !== null && !row.hasAttribute("aria-expanded"))}>
      <div className="mb-1 flex h-9 shrink-0 items-center gap-0.5">
        <div className="min-w-0 flex-1"><Scope repos={repos} inside={inside} onChoose={choose} /></div>
        <IconButton icon="add" size="sm" label={t("git.newBranch")} disabled={busy || usable.length === 0} onClick={startBranch} />
        <IconButton icon="refresh" size="sm" label={t("git.fetch")} disabled={busy || fetching.feedback === "running" || usable.length === 0} onClick={fetchAll}>
          <ActionFeedbackIcon icon={RefreshCw} feedback={fetching.feedback} spin iconClassName="size-4" />
        </IconButton>
      </div>
      <Special inside={inside} repos={repos} />
      {usable.length > 0 && (
        <>
          <motion.div layoutScroll data-git-scroll className="k-thin-scroll relative -mx-2 min-h-0 flex-1 overflow-y-auto px-2 pb-2">
            <Branches key={scope} repos={usable} named={!inside} now={now} open={open} />
          </motion.div>
          <GitShelf repos={usable} now={now} open={open} />
        </>
      )}
    </section>
  );
}

/** What there is to say when a project has nothing to show. */
function Special({ inside, repos }: { inside?: ShownRepo; repos: readonly ShownRepo[] }) {
  const { t } = useTranslation();
  const loading = <p className="px-2 pt-3 text-ui text-panel-dim">{t("common.loading")}</p>;
  if (!inside) {
    const failed = repos.filter(({ data }) => data.error && !data.notRepo);
    return (
      <>
        {repos.length > 0 && repos.every(({ data }) => !data.ready && !data.error && !data.notRepo) && loading}
        {/* One that cannot be read does not take the others away. */}
        {failed.map(({ project, data }) => (
          <Item key={data.home} title={data.error ?? undefined} onClick={data.retry} className="cursor-pointer">
            <Icon name="warning" className="size-[13px] shrink-0 text-warning" />
            <span className="min-w-0 flex-1 truncate">{project}</span>
            <span className="shrink-0 text-[length:var(--k-text-row)] text-panel-dim">{t("git.retryStatus")}</span>
          </Item>
        ))}
      </>
    );
  }
  const { data } = inside;
  if (data.notRepo) return <NotRepoState busy={data.commands.busy} onInit={data.init} />;
  if (data.error) return <StatusErrorState message={data.error} busy={data.commands.busy} onRetry={data.retry} />;
  return data.ready ? null : loading;
}

/** Whose branches the list shows, as over the chats. */
function Scope({ repos, inside, onChoose }: { repos: readonly ShownRepo[]; inside?: ShownRepo; onChoose: (home: string) => void }) {
  const { t } = useTranslation();
  const mark = (all: boolean) => <Icon name={all ? "allProjects" : "project"} className="size-[13px] shrink-0 text-panel-dim" />;
  const name = inside?.project ?? t("shell.allProjects");
  const row = (home: string, label: string, fine = false) => (
    <DropdownMenuItem key={home} onSelect={() => onChoose(home)} className="h-8 cursor-pointer">
      {mark(home === "")}
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {fine && <span className="text-[12.5px] text-panel-dim">{t("gitPanel.upToDate")}</span>}
      {home === (inside?.data.home ?? "") && <Icon name="check" size="inline" />}
    </DropdownMenuItem>
  );
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Item aria-label={`${t("gitPanel.projects")}: ${name}`} className="group/place w-fit max-w-full cursor-pointer font-semibold data-[state=open]:bg-hover">
          {mark(!inside)}
          <span className="min-w-0 truncate">{name}</span>
          <Icon name="collapse" size="inline" className="shrink-0 text-panel-dim transition-transform duration-(--k-dur-base) ease-(--k-ease) group-data-[state=open]/place:rotate-180" />
        </Item>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" aria-label={t("gitPanel.projects")} className="k-thin-scroll max-h-[min(360px,var(--radix-dropdown-menu-content-available-height))] w-[240px] overflow-y-auto">
        {row("", t("shell.allProjects"))}
        {repos.map(({ project, data }) => row(data.home, project, isFine(data)))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Nothing of the project is to be done. */
const isFine = ({ model, repo }: Repository) => model.branches.every((branch) => isQuiet(nextStep(branch, branchParts(repo.commits, branch.name, repo.base), repo.base, Date.now())));

export interface Listed extends ShownRepo {
  branch: LocalBranch;
  parts: BranchParts;
  step: Step;
  /** The same wherever the list puts it. */
  key: string;
}

/** Longer than the other moves of the app: the eye has to follow a row through
 *  the list. */
const TRAVEL = { duration: 0.5, ease: kEase };
const STILL = { duration: 0 };

/** Every branch under what it needs next; those that need nothing are last, after
 *  a line. One that changes group is seen going there. A project in order is
 *  shown only by itself: with the others it says nothing. */
function Branches({ repos, named, now, open }: { repos: readonly ShownRepo[]; named: boolean; now: Reading | null; open: (what: Reading) => void }) {
  const { t } = useTranslation();
  const [all, setAll] = useState<readonly Step[]>([]);
  const listed = useMemo(() => {
    const clock = Date.now();
    return repos
      .flatMap((one) => one.data.model.branches.map((branch): Listed => {
        const { commits, base } = one.data.repo;
        const parts = branchParts(commits, branch.name, base);
        return { ...one, key: branchKey(one.data.home, branch.name), branch, parts, step: nextStep(branch, parts, base, clock) };
      }).concat(one.data.model.remotes.map(({ name, tip }): Listed => {
        const branch: LocalBranch = { name: `origin/${name}`, tip, files: 0 };
        return { ...one, key: branchKey(one.data.home, name), branch, parts: branchParts(one.data.repo.commits, branch.name, one.data.repo.base), step: "remote" };
      })))
      .sort((a, b) => (b.branch.tip?.authoredAt ?? 0) - (a.branch.tip?.authoredAt ?? 0));
  }, [repos]);
  const read = now?.from ?? now;
  const isOpen = ({ data: { repo }, branch }: Listed) => read?.repo.home === repo.home && read.branch.name === branch.name && read.kind !== "stash" && !(read.kind === "log" && read.of === "all");
  const list = useRef<HTMLDivElement>(null);
  const { settled, landed } = useLanded(listed, repos.length);
  useFollow(list, landed);
  const openOne = ({ data, branch }: Listed) => open({ repo: data.repo, branch, kind: "log", of: "branch" });
  const group = (step: Step) => {
    const of = listed.filter((one) => one.step === step && (step !== "clean" || !named || landed.has(one.key) || isOpen(one)));
    if (of.length === 0) return null;
    // The one being read, or just arrived, is never behind "show more".
    const shown = isQuiet(step) && !all.includes(step) ? of.filter((one, at) => at < REST || isOpen(one) || landed.has(one.key)) : of;
    return (
      <motion.div key={step} layout="position" exit={{ opacity: 0 }} className="not-first:mt-4">
        {step === "merged" ? <Merged all={of} named={named} isOpen={isOpen} landed={landed} onOpen={openOne} /> : (
          <Group icon={STEP_ICON[step]} turning={step === "working"} title={t(step === "remote" ? "gitPanel.fromOthers" : `gitPanel.step.${step}`)} count={of.length} quiet={isQuiet(step)}>
            {shown.map((one) => {
              const shared = { named, opened: isOpen(one), landed: landed.has(one.key), onOpen: () => openOne(one) };
              return step === "remote" ? <OtherRow key={one.key} one={one} {...shared} /> : <BranchRow key={one.key} one={one} {...shared} />;
            })}
            {shown.length < of.length && <li><Item tone="quiet" data-git-row aria-expanded={false} onClick={() => setAll([...all, step])} className="h-8 cursor-pointer pl-[29px]">{t("shell.showMore", { count: of.length - shown.length })}</Item></li>}
          </Group>
        )}
      </motion.div>
    );
  };
  const work = STEPS.filter((step) => !isQuiet(step)).map(group);
  const rest = STEPS.filter(isQuiet).map(group);
  return (
    <MotionConfig reducedMotion="user" transition={settled ? TRAVEL : STILL}>
      <LayoutGroup>
        <div ref={list}>
          {work}
          <motion.div layout="position" className={work.some(Boolean) && rest.some(Boolean) ? "mt-4 border-t border-line-subtle pt-3" : undefined}>
            <AnimatePresence initial={false}>{rest.filter(Boolean)}</AnimatePresence>
          </motion.div>
        </div>
      </LayoutGroup>
    </MotionConfig>
  );
}

/** A branch: its name and who works on it, then the project and whether it has
 *  a folder of its own. At the end, how much there is of what its group says. */
function BranchRow({ one: { project, data, branch, parts, step, key }, named, opened, landed, onOpen }: { one: Listed; named: boolean; opened: boolean; landed: boolean; onOpen: () => void }) {
  const { t } = useTranslation();
  const { name, path, work, tip } = branch;
  const doing = useDoing((s) => s[key]);
  const status = useGitStore((s) => (path ? s.statusByWorkspace[path] : undefined));
  const sums = useMemo(() => sumLines(status ? changedFiles(status) : []), [status]);
  const age = tip && relativeTime(tip.authoredAt);
  const apart = path !== undefined && path !== data.home;
  const shared = {
    label: name, title: [name, work?.title, age].filter(Boolean).join("\n"), who: work ? <EngineIcon engine={work.engine} size={13} className="shrink-0" /> : undefined,
    mark: doing && <Spinner />, moves: key, landed, opened, entries: () => data.commands.branchEntries(branch), onOpen,
  };
  const now = doing && t(`gitPanel.doing.${doing}`);
  if (isQuiet(step)) return <LineRow {...shared} end={now ?? (named ? project : age)} />;
  const commits = step === "push" ? parts.fresh : step === "pull" ? parts.coming : parts.done;
  return (
    <Row
      {...shared}
      tone={step === "working" ? "k-title-light" : "text-fg-1"}
      project={[named && project, apart && t("gitPanel.worktree")].filter(Boolean).join(", ")}
      facts={<>
        {!named && (work ? <ItemFact icon="conversation" text={work.title} /> : <span className="truncate">{age}</span>)}
      </>}
      end={now ?? (step === "working" || step === "commit" ? <Stats {...sums} /> : <span className="k-tnum">{step === "review" ? `#${work?.pull}` : t("gitPanel.commitCount", { count: commits.length })}</span>)}
    />
  );
}
