import { PlainButton } from "@thock/ui/components/base/buttons/plain-button";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import ChevronsDown from "lucide-react/dist/esm/icons/chevrons-down";
import ExternalLink from "lucide-react/dist/esm/icons/external-link";
import FolderX from "lucide-react/dist/esm/icons/folder-x";
import Inbox from "lucide-react/dist/esm/icons/inbox";
import Network from "lucide-react/dist/esm/icons/network";
import Plus from "lucide-react/dist/esm/icons/plus";
import RefreshCw from "lucide-react/dist/esm/icons/refresh-cw";
import Search from "lucide-react/dist/esm/icons/search";
import TriangleAlert from "lucide-react/dist/esm/icons/triangle-alert";
import { ipc, type GithubIssue, type Workspace } from "@thock/ipc/ipc";
import { openExternal } from "@thock/ipc/platform";
import { ActionFeedbackIcon, useActionFeedback } from "@thock/ui/components/base/action-feedback";
import { ProjectIcon } from "@thock/ui/kit/project-icons";
import { clockOptions } from "@thock/ui/kit/clock";
import { Button } from "@thock/ui/shadcn/button";
import { Select, SelectContent, SelectItem, SelectTrigger } from "@thock/ui/shadcn/select";
import { Skeleton } from "@thock/ui/shadcn/skeleton";
import { EmptyState, PageFrame } from "../PageFrame";
import { BoardView } from "./BoardView";
import { errorKey } from "./errors";
import { applyFilters, DEFAULT_FILTERS, toggleValue, type Filters } from "./filters";
import { GhBanner, GhConfirm, GhMenu, UseGhButton, useGhLogin } from "./GhLogin";
import { IssueDialog } from "./IssueDialog";
import { IssueMenu, useIssueMenu } from "./IssueMenu";
import { GROUPS, type GroupBy } from "./kind";
import { ListView } from "./ListView";
import { indexOf, type LinkChoice } from "./map";
import { MapView } from "./MapView";
import { NewIssueDialog } from "./NewIssueDialog";
import { recallFilters, recallOneOf, remember } from "./prefs";
import { Toolbar, TRACKER_VIEWS, type TrackerView } from "./Toolbar";
import { useIssues } from "./use-issues";
import { WorkDialog } from "./WorkDialog";

/**
 * Tracker: a project's GitHub issues as a List (default), a Board or a Map of
 * what unblocks what, each issue opened in a dialog where it can be
 * edited. Private repositories, organizations, the Map, editing and new issues
 * need the gh login, which the user allows explicitly.
 */
export function TrackerPage(props: {
  workspaces: Workspace[];
  activePath: string | null;
  /** Starts a conversation in the project with `text` ready to be sent. */
  onWork: (path: string, text: string) => void;
}) {
  const projects = props.workspaces.filter((w) => w.kind !== "worktree");
  const [path, setPath] = useState<string | null>(props.activePath ?? projects[0]?.path ?? null);
  // View, grouping and filters are each project's own: the page starts over with it.
  return <ProjectTracker key={path ?? ""} projects={projects} path={path} onProject={setPath} onWork={props.onWork} />;
}

function ProjectPicker({ projects, path, onProject }: { projects: Workspace[]; path: string | null; onProject: (path: string) => void }) {
  const { t } = useTranslation();
  const project = projects.find((w) => w.path === path);
  if (projects.length === 0) return null;
  return (
    <Select value={path ?? undefined} onValueChange={onProject}>
      <SelectTrigger
        aria-label={t("views.tracker.chooseProject")}
        className="h-9 max-w-full min-w-0 border-transparent bg-transparent px-2 text-hero shadow-none hover:bg-accent dark:bg-transparent"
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
}) {
  const { projects, path, onProject } = props;
  const { t, i18n } = useTranslation();
  const issues = useIssues(path);
  const login = useGhLogin(() => void issues.refresh());
  const refreshAction = useActionFeedback({ spin: true });
  const moreAction = useActionFeedback({ spin: true });
  const searchAction = useActionFeedback({ spin: true });
  const [view, setView] = useState<TrackerView>(() => recallOneOf("view", TRACKER_VIEWS, "list", path));
  const [groupBy, setGroupBy] = useState<GroupBy>(() => recallOneOf("group", GROUPS, "status", path));
  const [filters, setFiltersState] = useState<Filters>(() => recallFilters(path));
  const setFilters = (next: Filters) => {
    setFiltersState(next);
    remember("filters", JSON.stringify(next), path);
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
  const canEdit = !!login.gh?.enabled;

  const { data, error, loading } = issues;
  const index = useMemo(() => indexOf(data?.issues ?? []), [data]);
  const all = useMemo(() => [...index.byNumber.values()], [index]);
  const searched = found !== null && found.query === query.trim();
  const foundNumbers = useMemo(() => new Set(searched && found ? found.numbers : []), [searched, found]);
  const { shown, hiddenDone } = useMemo(
    () => applyFilters(all, filters, query, index, foundNumbers),
    [all, filters, query, index, foundNumbers],
  );
  const openLoaded = useMemo(() => all.filter((i) => !i.closed).length, [all]);
  const openedIssue = opened !== null ? index.byNumber.get(opened) : undefined;
  const showDone = () => setFilters(toggleValue(filters, "status", "done"));

  const created = (issue: GithubIssue, linked: boolean) => {
    setCreating(false);
    setSendError(linked ? null : t("views.tracker.link.notSaved", { number: issue.number }));
    issues.added(issue);
    setOpened(issue.number);
  };
  const send = async (number: number, patch: Partial<GithubIssue>, write: (path: string) => Promise<void>) => {
    if (!path || sending) return;
    setSending(true);
    setSendError(null);
    try {
      await write(path);
      issues.changed(number, patch);
    } catch (e) {
      setSendError(t(errorKey(e)));
    } finally {
      setSending(false);
    }
  };
  const link = ({ number, change, patch }: LinkChoice) => void send(number, patch, (p) => ipc.gitGithubIssueRelation(p, number, change));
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
      if (!error) return <LoadingRows />;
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
    if (view === "map" && !data.relations) {
      return (
        <EmptyState
          icon={<Network className="size-8" />}
          title={t("views.tracker.mapNeedsGh")}
          body={t("views.tracker.mapNeedsGhHelp")}
          action={login.offer ? <UseGhButton login={login} /> : undefined}
        />
      );
    }
    if (shown.length === 0) {
      // GitHub's search needs the login (GraphQL), like the relations.
      const canSearch = query.trim() !== "" && data.relations && !searched;
      const clear = hiddenDone > 0 ? null : (
        <Button variant="outline" size="sm" onClick={() => (setQuery(""), setFilters(DEFAULT_FILTERS))}>
          {t("views.tracker.clearFilters")}
        </Button>
      );
      return (
        <EmptyState
          icon={<Search className="size-8" />}
          title={t("views.tracker.noMatch")}
          body={searched && found?.numbers.length === 0 ? t("views.tracker.githubNone") : undefined}
          action={
            canSearch || clear ? (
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
                {clear}
              </span>
            ) : undefined
          }
        />
      );
    }
    if (view === "map") return <MapView issues={shown} index={index} onOpen={setOpened} onLink={canEdit && !sending ? link : undefined} />;
    const View = view === "board" ? BoardView : ListView;
    return <View issues={shown} index={index} groupBy={groupBy} onOpen={setOpened} />;
  };

  return (
    <PageFrame
      wide
      title={
        <span className="flex flex-wrap items-center gap-x-1">
          {t("shell.tracker")}
          <ProjectPicker projects={projects} path={path} onProject={onProject} />
        </span>
      }
      subtitle={
        data ? (
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <PlainButton
              className="flex cursor-pointer items-center gap-1 hover:text-fg-1 hover:underline"
              onClick={() => openExternal(`https://github.com/${data.repo}/issues`)}
            >
              {data.repo}
              <ExternalLink aria-hidden className="size-3.5" />
            </PlainButton>
            <span aria-live="polite">
              {sending
                ? t("views.tracker.saving")
                : loading
                ? t("views.tracker.refreshing")
                : t("views.tracker.updatedAt", { time: issues.at?.toLocaleTimeString(i18n.language, { hour: "2-digit", minute: "2-digit", ...clockOptions() }) })}
            </span>
          </span>
        ) : (
          t("views.tracker.subtitle")
        )
      }
      actions={
        <>
          <GhMenu login={login} />
          <Button
            variant="outline"
            size="sm"
            title={t("views.tracker.refreshHelp")}
            disabled={!path || loading || refreshAction.feedback === "running"}
            onClick={refresh}
          >
            <ActionFeedbackIcon icon={RefreshCw} feedback={refreshAction.feedback} spin />
            {t("views.tracker.refresh")}
          </Button>
          {canEdit && all.length > 0 && newIssue}
        </>
      }
    >
      <GhBanner login={login} />
      {data && all.length > 0 && (
        <Toolbar
          issues={all}
          index={index}
          query={query}
          onQuery={(q) => {
            setQuery(q);
            setSearchError(null);
          }}
          filters={filters}
          onFilters={setFilters}
          groupBy={groupBy}
          onGroupBy={(g) => {
            setGroupBy(g);
            remember("group", g, path);
          }}
          view={view}
          onView={(v) => {
            setView(v);
            remember("view", v, path);
          }}
        />
      )}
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
        <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive">
          {t(errorKey(login.error ?? error))}
        </p>
      )}
      {searchError && (
        <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive">
          {searchError}
        </p>
      )}
      {sendError && (
        <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive">
          {sendError}
        </p>
      )}
      {/* The views' own layout stays: this only listens. */}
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
          onState={(issue, closed) => void send(issue.number, { closed }, (p) => ipc.gitGithubIssueUpdate(p, issue.number, { state: closed ? "closed" : "open" }))}
        />
      )}
      {hiddenDone > 0 && (view !== "map" || data?.relations) && (
        <p className="flex items-center justify-center gap-2 text-sm text-muted-foreground">
          {t("views.tracker.doneHidden", { count: hiddenDone })}
          <Button variant="outline" size="sm" onClick={showDone}>
            {t("views.tracker.showDone")}
          </Button>
        </p>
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
    </PageFrame>
  );
}

function LoadingRows() {
  return (
    <div aria-busy className="overflow-hidden rounded-lg border">
      <Skeleton className="h-9 rounded-none" />
      {[72, 55, 64, 48, 60].map((width) => (
        <div key={width} className="flex h-9 items-center gap-3 px-3">
          <Skeleton className="h-3 w-8" />
          <Skeleton className="h-3" style={{ width: `${width}%` }} />
        </div>
      ))}
    </div>
  );
}
