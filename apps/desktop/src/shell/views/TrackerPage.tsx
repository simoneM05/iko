import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { ipc, type GithubIssues, type Workspace } from "@thock/ipc/ipc";
import { openExternal } from "@thock/ipc/platform";
import { Button, Icon } from "@thock/ui/kit/primitives";
import { EmptyState, PageFrame } from "./PageFrame";

type Load =
  | { state: "idle" | "loading" }
  | { state: "ok"; data: GithubIssues }
  | { state: "error"; code: string };

/**
 * Tracker: the open GitHub issues of a project's `origin` repository, read
 * from GitHub's public API (no credentials). Loaded when the page is opened
 * or the project changes, and again on Refresh; never on a timer.
 */
export function TrackerPage(props: { workspaces: Workspace[]; activePath: string | null }) {
  const { t } = useTranslation();
  const [path, setPath] = useState<string | null>(props.activePath ?? props.workspaces[0]?.path ?? null);
  const [load, setLoad] = useState<Load>({ state: "idle" });

  const fetchIssues = useCallback((target: string) => {
    setLoad({ state: "loading" });
    ipc
      .gitGithubIssues(target)
      .then((data) => setLoad({ state: "ok", data }))
      .catch((e) => setLoad({ state: "error", code: String(e) }));
  }, []);

  useEffect(() => {
    if (path) fetchIssues(path);
  }, [path, fetchIssues]);

  const errorKey = load.state === "error" && /^github\.err\.[a-z_]+$/.test(load.code) ? `views.tracker.${load.code.slice(11)}` : "views.tracker.network";

  return (
    <PageFrame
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
          <Button variant="secondary" icon="refresh" disabled={!path || load.state === "loading"} onClick={() => path && fetchIssues(path)}>
            {t("views.tracker.refresh")}
          </Button>
        </>
      }
    >
      {!path && <EmptyState icon={<Icon name="tracker" size="empty" />} title={t("views.tracker.noProject")} />}
      {load.state === "loading" && <p className="text-ui text-fg-3">{t("common.loading")}</p>}
      {load.state === "error" && <EmptyState icon={<Icon name="warning" size="empty" />} title={t(errorKey)} />}
      {load.state === "ok" && load.data.issues.length === 0 && (
        <EmptyState icon={<Icon name="done" size="empty" />} title={t("views.tracker.none")} />
      )}
      {load.state === "ok" && load.data.issues.length > 0 && (
        <ul role="list" className="rounded-lg border">
          {load.data.issues.map((issue) => (
            <li key={issue.number} className="border-b last:border-b-0">
              <button
                type="button"
                onClick={() => openExternal(issue.url)}
                title={t("views.tracker.open")}
                className="k-press flex w-full cursor-pointer items-start gap-3 px-3 py-2.5 text-left transition-colors duration-(--k-dur-instant) hover:bg-hover"
              >
                <Icon name="tracker" className="mt-0.5 text-fg-3" />
                <span className="flex min-w-0 flex-1 flex-col gap-1">
                  <span className="text-ui text-fg-1">
                    <span className="k-tnum mr-1.5 text-fg-3">#{issue.number}</span>
                    {issue.title}
                  </span>
                  {issue.labels.length > 0 && (
                    <span className="flex flex-wrap gap-1">
                      {issue.labels.map((label) => (
                        <span key={label.name} className="inline-flex items-center gap-1 rounded-md border px-1.5 text-small text-fg-3">
                          <span className="size-1.5 rounded-full" style={{ background: /^[0-9a-f]{6}$/i.test(label.color) ? `#${label.color}` : undefined }} />
                          {label.name}
                        </span>
                      ))}
                    </span>
                  )}
                </span>
                {issue.assignees.length > 0 && <span className="truncate text-small text-fg-3">{issue.assignees.join(", ")}</span>}
                {issue.comments > 0 && (
                  <span className="k-tnum flex items-center gap-1 text-small text-fg-3">
                    <Icon name="conversation" size="inline" />
                    {issue.comments}
                  </span>
                )}
              </button>
            </li>
          ))}
        </ul>
      )}
    </PageFrame>
  );
}
