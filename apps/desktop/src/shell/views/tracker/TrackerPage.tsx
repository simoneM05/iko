import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import ChevronsDown from "@thock/ui/icons/chevrons-down";
import ExternalLink from "@thock/ui/icons/external-link";
import EyeOff from "@thock/ui/icons/eye-off";
import FolderX from "@thock/ui/icons/folder-x";
import Inbox from "@thock/ui/icons/inbox";
import Plus from "@thock/ui/icons/plus";
import RefreshCw from "@thock/ui/icons/refresh-cw";
import Search from "@thock/ui/icons/search";
import TriangleAlert from "@thock/ui/icons/triangle-alert";
import { ipc, type GithubIssue, type Workspace } from "@thock/ipc/ipc";
import { openLink } from "@thock/workbench/features/site/open-link";
import { ActionFeedbackIcon, useActionFeedback } from "@thock/ui/components/base/action-feedback";
import { PanelPage } from "@thock/ui/kit/panel-page";
import { ProjectIcon } from "@thock/ui/kit/project-icons";
import { clockOptions } from "@thock/ui/kit/clock";
import { Button } from "@thock/ui/shadcn/button";
import { Select, SelectContent, SelectItem, SelectTrigger } from "@thock/ui/shadcn/select";
import { Skeleton } from "@thock/ui/shadcn/skeleton";
import { EmptyState } from "../PageFrame";
import { BoardView } from "./BoardView";
import { errorKey } from "./errors";
import { searchIssues } from "./filters";
import { GhBanner, GhConfirm, GhMenu, UseGhButton, useGhLogin } from "./GhLogin";
import { IssueDialog } from "./IssueDialog";
import { IssueMenu, useIssueMenu } from "./IssueMenu";
import { STATUSES, statusOf, type Status } from "./kind";
import { indexOf } from "./map";
import { NewIssueDialog } from "./NewIssueDialog";
import { recallHidden, remember } from "./prefs";
import { ShowMenu } from "./ShowMenu";
import { useIssues } from "./use-issues";
import { WorkDialog } from "./WorkDialog";

/** An issue asked for from outside the page. */
interface Wanted {
  workspacePath: string;
  number: number;
}

/**
 * Issues: a project's GitHub issues on a board, one column per status, each
 * opened in a dialog where it can be edited. Private repositories,
 * organizations, editing and new issues need the gh login, which the user
 * allows explicitly.
 */
export function TrackerPage(props: {
  workspaces: Workspace[];
  activePath: string | null;
  /** Starts a conversation in the project with `text` ready to be sent. */
  onWork: (path: string, text: string) => void;
  onClose: () => void;
  /** Opens this issue once, each time another object is given. */
  openIssue?: Wanted | null;
  /** For the chat that already works on an issue. Not called yet: nothing
   *  says which chat an issue belongs to. */
  onOpenChat?: (threadId: string) => void;
}) {
  const { openIssue } = props;
  const projects = props.workspaces.filter((w) => w.kind !== "worktree");
  const [path, setPath] = useState<string | null>(openIssue?.workspacePath ?? props.activePath ?? projects[0]?.path ?? null);
  const [wanted, setWanted] = useState<Wanted | null>(null);
  useEffect(() => {
    if (!openIssue) return;
    setPath(openIssue.workspacePath);
    setWanted(openIssue);
  }, [openIssue]);
  const onShown = useCallback(() => setWanted(null), []);
  // Hidden columns and search are each project's own: the page starts over with it.
  return (
    <ProjectTracker
      key={path ?? ""}
      projects={projects}
      path={path}
      onProject={(next) => {
        setWanted(null);
        setPath(next);
      }}
      onWork={props.onWork}
      onClose={props.onClose}
      wanted={wanted !== null && wanted.workspacePath === path ? wanted.number : null}
      onShown={onShown}
    />
  );
}

function ProjectPicker({ projects, path, onProject }: { projects: Workspace[]; path: string | null; onProject: (path: string) => void }) {
  const { t } = useTranslation();
  const project = projects.find((w) => w.path === path);
  if (projects.length === 0) return null;
  return (
    <Select value={path ?? undefined} onValueChange={onProject}>
      <SelectTrigger
        aria-label={t("views.tracker.chooseProject")}
        className="h-8 max-w-full min-w-0 border-transparent bg-transparent px-2 text-sm font-medium shadow-none hover:bg-hover dark:bg-transparent dark:hover:bg-hover"
      >
        <span className="flex min-w-0 items-center gap-2">
          <ProjectIcon icon={project?.icon} className="text-muted-foreground" />
          <span className="truncate">{project?.name ?? t("views.tracker.chooseProject")}</span>
        </span>
      </SelectTrigger>
      <SelectContent position="popper" align="start">
        {projects.map((w) => (
          <SelectItem key={w.id} value={w.path}>
            <ProjectIcon icon={w.icon} className="text-muted-foreground" />
            {w.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function ProjectTracker(props: {
  projects: Workspace[];
  path: string | null;
  onProject: (path: string) => void;
  onWork: (path: string, text: string) => void;
  onClose: () => void;
  /** The issue to open as soon as the issues are read. */
  wanted: number | null;
  onShown: () => void;
}) {
  const { projects, path, onProject, wanted, onShown } = props;
  const { t, i18n } = useTranslation();
  const issues = useIssues(path);
  const login = useGhLogin(() => void issues.refresh());
  const refreshAction = useActionFeedback({ spin: true });
  const moreAction = useActionFeedback({ spin: true });
  const searchAction = useActionFeedback({ spin: true });
  const [hidden, setHiddenState] = useState<Status[]>(() => recallHidden(path));
  const setHidden = (next: Status[]) => {
    setHiddenState(next);
    remember("hidden", JSON.stringify(next), path);
  };
  const [query, setQuery] = useState("");
  /** What GitHub's search found, and for which text: it counts only while
   *  the search box still says the same. */
  const [found, setFound] = useState<{ query: string; numbers: number[] } | null>(null);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [opened, setOpened] = useState<number | null>(null);
  const [creating, setCreating] = useState(false);
  /** The issue a conversation is about to start on. */
  const [working, setWorking] = useState<number | null>(null);
  const menu = useIssueMenu();
  /** A change made outside the dialog is being sent, or why it was refused. */
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  /** The issue last closed or reopened from the board, until the next change. */
  const [moved, setMoved] = useState<{ number: number; closed: boolean } | null>(null);
  const canEdit = !!login.gh?.enabled;

  const { data, error, loading } = issues;
  const index = useMemo(() => indexOf(data?.issues ?? []), [data]);
  const all = useMemo(() => [...index.byNumber.values()], [index]);
  const searched = found !== null && found.query === query.trim();
  const foundNumbers = useMemo(() => new Set(searched && found ? found.numbers : []), [searched, found]);
  const shown = useMemo(() => searchIssues(all, query, foundNumbers), [all, query, foundNumbers]);
  const counts = useMemo(() => {
    const out: Record<Status, number> = { ready: 0, doing: 0, blocked: 0, done: 0 };
    for (const issue of all) out[statusOf(issue, index)] += 1;
    return out;
  }, [all, index]);
  const openLoaded = useMemo(() => all.filter((i) => !i.closed).length, [all]);
  const openedIssue = opened !== null ? index.byNumber.get(opened) : undefined;

  useEffect(() => {
    if (wanted === null || !data) return;
    if (index.byNumber.has(wanted)) setOpened(wanted);
    else setSendError(t("views.tracker.notLoaded", { number: wanted }));
    onShown();
  }, [wanted, data, index, onShown, t]);

  const created = (issue: GithubIssue, linked: boolean) => {
    setCreating(false);
    setSendError(linked ? null : t("views.tracker.link.notSaved", { number: issue.number }));
    issues.added(issue);
    setOpened(issue.number);
  };
  const setClosed = async (issue: Pick<GithubIssue, "number">, closed: boolean) => {
    if (!path || sending) return;
    setSending(true);
    setSendError(null);
    setMoved(null);
    try {
      await ipc.gitGithubIssueUpdate(path, issue.number, { state: closed ? "closed" : "open" });
      issues.changed(issue.number, { closed });
      setMoved({ number: issue.number, closed });
    } catch (e) {
      setSendError(t(errorKey(e)));
    } finally {
      setSending(false);
    }
  };
  const work = (number: number) => {
    setOpened(null);
    setWorking(number);
  };
  const workingIssue = working !== null ? index.byNumber.get(working) : undefined;
  const newIssue = (
    <Button size="sm" onClick={() => setCreating(true)}>
      <Plus />
      {t("views.tracker.newIssue")}
    </Button>
  );

  const refresh = () => {
    let ok = false;
    void refreshAction.start(
      async () => {
        ok = await issues.refresh();
      },
      () => !ok,
    );
  };

  const loadMore = () => {
    let ok = false;
    void moreAction.start(
      async () => {
        ok = await issues.more();
      },
      () => !ok,
    );
  };

  /** Asked from the empty result: the loaded issues match nothing. */
  const searchGithub = () => {
    const text = query.trim();
    let ok = false;
    setSearchError(null);
    void searchAction.start(
      async () => {
        try {
          setFound({ query: text, numbers: await issues.search(text) });
          ok = true;
        } catch (e) {
          setSearchError(t(errorKey(e)));
        }
      },
      () => !ok,
    );
  };

  const content = () => {
    if (!path) return <EmptyState icon={<FolderX className="size-8" />} title={t("views.tracker.noProject")} />;
    if (!data) {
      if (!error) return <LoadingBoard />;
      const maybePrivate = error === "github.err.not_found" && login.offer;
      return (
        <EmptyState
          icon={<TriangleAlert className="size-8" />}
          title={t(errorKey(error))}
          body={maybePrivate ? t("views.tracker.privateHelp") : undefined}
          action={maybePrivate ? <UseGhButton login={login} /> : undefined}
        />
      );
    }
    if (all.length === 0) return <EmptyState icon={<Inbox className="size-8" />} title={t("views.tracker.none")} action={canEdit ? newIssue : undefined} />;
    if (shown.length === 0) {
      // GitHub's search needs the login (GraphQL), like the relations.
      const canSearch = query.trim() !== "" && data.relations && !searched;
      return (
        <EmptyState
          icon={<Search className="size-8" />}
          title={t("views.tracker.noMatch")}
          body={searched && found?.numbers.length === 0 ? t("views.tracker.githubNone") : undefined}
          action={
            <span className="flex flex-wrap justify-center gap-2">
              {canSearch && (
                <Button
                  variant="outline"
                  size="sm"
                  title={t("views.tracker.searchGithubHelp")}
                  disabled={searchAction.feedback === "running"}
                  onClick={searchGithub}
                >
                  <ActionFeedbackIcon icon={Search} feedback={searchAction.feedback} spin />
                  {t("views.tracker.searchGithub")}
                </Button>
              )}
              <Button variant="outline" size="sm" onClick={() => setQuery("")}>
                {t("views.tracker.clearSearch")}
              </Button>
            </span>
          }
        />
      );
    }
    // What a search finds shows wherever it is.
    const without = query.trim() ? [] : hidden;
    if (without.length === STATUSES.length) {
      return (
        <EmptyState
          icon={<EyeOff className="size-8" />}
          title={t("views.tracker.allHidden")}
          action={
            <Button variant="outline" size="sm" onClick={() => setHidden([])}>
              {t("views.tracker.showAll")}
            </Button>
          }
        />
      );
    }
    return (
      <BoardView
        issues={shown}
        index={index}
        hidden={without}
        onOpen={setOpened}
        onState={canEdit && !sending ? (issue, closed) => void setClosed(issue, closed) : undefined}
      />
    );
  };

  const alert = "rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive";
  return (
    <PanelPage
      title={t("views.tracker.title")}
      lead={
        <>
          {data && <span className="text-[13px] text-panel-dim tabular-nums">{data.openTotal ?? openLoaded}</span>}
          <ProjectPicker projects={projects} path={path} onProject={onProject} />
        </>
      }
      actions={canEdit && all.length > 0 && newIssue}
      onClose={props.onClose}
      className="gap-3 pt-3 pb-3 md:pb-5"
    >
      <div className="flex shrink-0 flex-wrap items-center gap-x-1 gap-y-2">
        {data && all.length > 0 && (
          <label className="flex h-9 min-w-0 flex-[1_1_180px] items-center gap-2 rounded-[10px] px-3 text-panel-dim inset-ring inset-ring-border focus-within:inset-ring-ring sm:max-w-80">
            <Search aria-hidden className="size-4 shrink-0" />
            <input
              type="search"
              value={query}
              aria-label={t("views.tracker.search")}
              title={t("views.tracker.searchHelp")}
              placeholder={t("views.tracker.search")}
              onChange={(e) => {
                setQuery(e.target.value);
                setSearchError(null);
              }}
              className="h-full w-full min-w-0 bg-transparent text-sm text-fg-1 outline-none placeholder:text-panel-dim"
            />
          </label>
        )}
        <div className="ml-auto flex items-center gap-1">
          {data && (
            <span aria-live="polite" className="mr-1 text-[13px] text-panel-dim max-md:sr-only">
              {sending
                ? t("views.tracker.saving")
                : loading
                ? t("views.tracker.refreshing")
                : t("views.tracker.updatedAt", { time: issues.at?.toLocaleTimeString(i18n.language, { hour: "2-digit", minute: "2-digit", ...clockOptions() }) })}
            </span>
          )}
          <Button
            variant="ghost"
            size="icon-sm"
            title={t("views.tracker.refreshHelp")}
            aria-label={t("views.tracker.refresh")}
            disabled={!path || loading || refreshAction.feedback === "running"}
            onClick={refresh}
          >
            <ActionFeedbackIcon icon={RefreshCw} feedback={refreshAction.feedback} spin />
          </Button>
          {data && (
            <Button
              variant="ghost"
              size="icon-sm"
              title={data.repo}
              aria-label={t("views.tracker.openOnGithub")}
              onClick={(event) => openLink(`https://github.com/${data.repo}/issues`, event)}
            >
              <ExternalLink />
            </Button>
          )}
          <GhMenu login={login} />
          {data && all.length > 0 && <ShowMenu counts={counts} hidden={hidden} onHidden={setHidden} />}
        </div>
      </div>
      <GhBanner login={login} />
      {data?.openPartial && all.length > 0 && (
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
          {typeof data.openTotal === "number"
            ? t("views.tracker.partialOf", { shown: openLoaded, total: data.openTotal })
            : t("views.tracker.partial", { shown: openLoaded })}
          {data.openMore ? (
            <Button
              variant="outline"
              size="sm"
              title={t("views.tracker.loadMoreHelp")}
              disabled={loading || moreAction.feedback === "running"}
              onClick={loadMore}
            >
              <ActionFeedbackIcon icon={ChevronsDown} feedback={moreAction.feedback} spin />
              {t("views.tracker.loadMore")}
            </Button>
          ) : (
            data.relations && <span>{t("views.tracker.partialLimit")}</span>
          )}
        </p>
      )}
      {foundNumbers.size > 0 && shown.length > 0 && (
        <p className="text-sm text-muted-foreground">{t("views.tracker.githubFound", { count: foundNumbers.size })}</p>
      )}
      {(login.error || (error && data)) && (
        <p role="alert" className={alert}>
          {t(errorKey(login.error ?? error))}
        </p>
      )}
      {searchError && (
        <p role="alert" className={alert}>
          {searchError}
        </p>
      )}
      {sendError && (
        <p role="alert" className={alert}>
          {sendError}
        </p>
      )}
      {moved && (
        <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
          {t(moved.closed ? "views.tracker.movedClosed" : "views.tracker.movedOpen", { number: moved.number })}
          <Button variant="outline" size="xs" onClick={() => void setClosed(moved, !moved.closed)}>
            {t("views.tracker.undo")}
          </Button>
        </p>
      )}
      {/* The board's own layout stays: this only listens. */}
      <div className="contents" onContextMenu={menu.onContextMenu}>
        {content()}
      </div>
      {menu.place && (
        <IssueMenu
          place={menu.place}
          index={index}
          canEdit={canEdit && !sending}
          onClose={menu.close}
          onOpen={setOpened}
          onWork={work}
          onState={(issue, closed) => void setClosed(issue, closed)}
        />
      )}

      {openedIssue && path && (
        <IssueDialog
          key={openedIssue.number}
          path={path}
          issue={openedIssue}
          index={index}
          canEdit={canEdit}
          onOpen={setOpened}
          onClose={() => setOpened(null)}
          onChanged={issues.changed}
          onWork={work}
        />
      )}
      {workingIssue && path && (
        <WorkDialog
          key={workingIssue.number}
          path={path}
          issue={workingIssue}
          index={index}
          onOpen={(n) => {
            setWorking(null);
            setOpened(n);
          }}
          onClose={() => setWorking(null)}
          onStart={(text) => {
            setWorking(null);
            props.onWork(path, text);
          }}
        />
      )}
      {creating && path && data && (
        <NewIssueDialog path={path} repo={data.repo} index={index} onClose={() => setCreating(false)} onCreated={created} />
      )}
      <GhConfirm login={login} />
    </PanelPage>
  );
}

function LoadingBoard() {
  return (
    <div aria-busy className="grid min-h-0 flex-1 grid-cols-2 gap-2.5 md:grid-cols-4">
      {STATUSES.map((status, i) => (
        <div key={status} className="flex flex-col gap-1.5 rounded-[14px] bg-panel-well p-1.5">
          <Skeleton className="m-2 h-3.5 w-20" />
          {Array.from({ length: 3 - (i % 2) }, (_, n) => (
            <Skeleton key={n} className="h-20 rounded-[11px]" />
          ))}
        </div>
      ))}
    </div>
  );
}
