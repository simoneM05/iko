import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ipc, type GithubIssue, type GithubIssues, type Workspace } from "@thock/ipc/ipc";
import { openExternal } from "@thock/ipc/platform";
import { Button, Icon } from "@thock/ui/kit/primitives";
import { EmptyState, PageFrame } from "./PageFrame";
import { GithubCodePanel, useGithubSignIn } from "./GithubSignIn";
import { BOARD_COLUMNS, boardOf } from "./tracker-board";

/** Where the user chooses which repositories the app may read. */
const INSTALL_URL = "https://github.com/apps/thock-desktop/installations/new";
/** Removing the authorization on GitHub's side is done there. */
const AUTHORIZATIONS_URL = "https://github.com/settings/apps/authorizations";

type Load =
  | { state: "idle" | "loading" }
  | { state: "ok"; data: GithubIssues }
  | { state: "error"; code: string };

/**
 * Tracker: a board of the GitHub issues of a project's `origin` repository, read
 * with the connected GitHub account if any. Loaded when the page is opened
 * or the project changes, and again on Refresh; never on a timer.
 */
export function TrackerPage(props: { workspaces: Workspace[]; activePath: string | null }) {
  const { t } = useTranslation();
  const [path, setPath] = useState<string | null>(props.activePath ?? props.workspaces[0]?.path ?? null);
  const [load, setLoad] = useState<Load>({ state: "idle" });

  /** undefined: not known, or not available (web client). */
  const [login, setLogin] = useState<string | null | undefined>(undefined);
  const request = useRef(0);

  const fetchIssues = useCallback((target: string) => {
    const mine = ++request.current;
    const settle = (next: Load) => {
      if (mine !== request.current) return;
      setLoad(next);
      // The backend signs out when GitHub refuses the token: keep the button in step.
      ipc.githubAccount().then((a) => setLogin(a.login)).catch(() => setLogin(undefined));
    };
    setLoad({ state: "loading" });
    ipc
      .gitGithubIssues(target)
      .then((data) => settle({ state: "ok", data }))
      .catch((e) => settle({ state: "error", code: String(e) }));
  }, []);

  const onConnected = useCallback(
    (name: string | null) => {
      setLogin(name);
      if (path) fetchIssues(path);
    },
    [path, fetchIssues],
  );
  const signIn = useGithubSignIn(onConnected);
  const [signOutError, setSignOutError] = useState<string | null>(null);
  const disconnect = () => {
    setSignOutError(null);
    ipc
      .githubSignOut()
      .then(() => {
        setLogin(null);
        openExternal(AUTHORIZATIONS_URL);
        if (path) fetchIssues(path);
      })
      .catch((e) => setSignOutError(String(e)));
  };

  useEffect(() => {
    if (path) fetchIssues(path);
  }, [path, fetchIssues]);

  const keyOf = (code: string) => (/^github\.err\.[a-z_]+$/.test(code) ? `views.tracker.${code.slice(11)}` : "views.tracker.network");
  const accountError = signIn.error ?? signOutError;
  const connectButton = login === null && !signIn.pending && (
    <Button disabled={signIn.starting} onClick={() => void signIn.start()}>
      {t("views.tracker.connect")}
    </Button>
  );
  const errorAction =
    load.state !== "error" ? undefined : load.code === "github.err.not_installed" ? (
      <Button onClick={() => openExternal(INSTALL_URL)}>{t("views.tracker.chooseRepos")}</Button>
    ) : load.code === "github.err.not_found" || load.code === "github.err.rate_limited" ? (
      connectButton || undefined
    ) : undefined;

  return (
    <PageFrame
      wide
      title={t("shell.tracker")}
      subtitle={load.state === "ok" ? t("views.tracker.subtitleRepo", { repo: load.data.repo }) : t("views.tracker.subtitle")}
      actions={
        <>
          {props.workspaces.length > 1 && (
            <select
              aria-label={t("shell.projects")}
              value={path ?? ""}
              onChange={(e) => setPath(e.target.value || null)}
              className="h-8 rounded-md border bg-background px-2 text-ui text-fg-1"
            >
              {props.workspaces.map((w) => (
                <option key={w.id} value={w.path}>
                  {w.name}
                </option>
              ))}
            </select>
          )}
          {login && (
            <Button variant="ghost" onClick={disconnect} title={t("views.tracker.disconnectHelp")}>
              {t("views.tracker.disconnect", { login })}
            </Button>
          )}
          {!errorAction && connectButton}
          <Button variant="secondary" icon="refresh" disabled={!path || load.state === "loading"} onClick={() => path && fetchIssues(path)}>
            {t("views.tracker.refresh")}
          </Button>
        </>
      }
    >
      {accountError && (
        <p role="alert" className="text-ui text-fg-1">
          {t(keyOf(accountError))}
        </p>
      )}
      {signIn.pending && <GithubCodePanel key={signIn.pending.id} signIn={signIn.pending} onCancel={signIn.cancel} />}
      {!path && <EmptyState icon={<Icon name="tracker" size="empty" />} title={t("views.tracker.noProject")} />}
      {load.state === "loading" && <p className="text-ui text-fg-3">{t("common.loading")}</p>}
      {load.state === "error" && <EmptyState icon={<Icon name="warning" size="empty" />} title={t(keyOf(load.code))} action={errorAction} />}
      {load.state === "ok" && load.data.issues.length === 0 && (
        <EmptyState icon={<Icon name="done" size="empty" />} title={t("views.tracker.none")} />
      )}
      {load.state === "ok" && load.data.issues.length > 0 && <Board issues={load.data.issues} />}
    </PageFrame>
  );
}

/** Read-only board: columns sit side by side when the sheet has room, stacked otherwise. */
function Board({ issues }: { issues: GithubIssue[] }) {
  const { t } = useTranslation();
  const board = boardOf(issues);
  return (
    <div className="@container">
      <div className="grid grid-cols-1 items-start gap-4 @2xl:grid-cols-3">
        {BOARD_COLUMNS.map((column) => (
          <section key={column} aria-labelledby={`tracker-${column}`} className="flex min-w-0 flex-col gap-2">
            <h2 id={`tracker-${column}`} className="flex items-center gap-2 px-1 text-ui font-medium text-fg-1">
              {t(`views.tracker.columns.${column}`)}
              <span className="k-tnum font-normal text-fg-3">{board[column].length}</span>
            </h2>
            {board[column].length === 0 ? (
              <p className="rounded-lg border border-dashed px-3 py-6 text-center text-small text-fg-3">{t("views.tracker.columnEmpty")}</p>
            ) : (
              <ul role="list" className="flex flex-col gap-2">
                {board[column].map((issue) => (
                  <li key={issue.number}>
                    <IssueCard issue={issue} />
                  </li>
                ))}
              </ul>
            )}
          </section>
        ))}
      </div>
    </div>
  );
}

function IssueCard({ issue }: { issue: GithubIssue }) {
  const { t } = useTranslation();
  return (
    <button
      type="button"
      onClick={() => openExternal(issue.url)}
      title={t("views.tracker.open")}
      className="k-press flex w-full cursor-pointer flex-col gap-2 rounded-lg border px-3 py-2.5 text-left transition-colors duration-(--k-dur-instant) hover:bg-hover"
    >
      <span className={`text-ui break-words ${issue.closed ? "text-fg-3" : "text-fg-1"}`}>
        <span className="k-tnum mr-1.5 text-fg-3">#{issue.number}</span>
        {issue.title}
      </span>
      {issue.labels.length > 0 && (
        <span className="flex flex-wrap gap-1">
          {issue.labels.map((label) => (
            <span key={label.name} className="inline-flex items-center gap-1 rounded-md border px-1.5 text-small text-fg-3">
              <span className="size-1.5 shrink-0 rounded-full" style={{ background: /^[0-9a-f]{6}$/i.test(label.color) ? `#${label.color}` : undefined }} />
              {label.name}
            </span>
          ))}
        </span>
      )}
      {(issue.assignees.length > 0 || issue.comments > 0) && (
        <span className="flex items-center gap-2 text-small text-fg-3">
          <span className="min-w-0 flex-1 truncate">{issue.assignees.join(", ")}</span>
          {issue.comments > 0 && (
            <span className="k-tnum flex items-center gap-1">
              <Icon name="conversation" size="inline" />
              {issue.comments}
            </span>
          )}
        </span>
      )}
    </button>
  );
}
