import { useEffect, useId, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { GithubMyIssue, GithubMyList, GithubPullState } from "@thock/ipc/ipc";
import { relativeTime } from "@thock/i18n/relative-time";
import { ActionFeedbackIcon, useActionFeedback } from "@thock/ui/components/base/action-feedback";
import { PlainButton } from "@thock/ui/components/base/buttons/plain-button";
import RefreshCw from "@thock/ui/icons/refresh-cw";
import type { IconName } from "@thock/ui/kit/icons";
import { Icon, kx } from "@thock/ui/kit/primitives";
import { setUiPref, useUiPrefs } from "@thock/ui/kit/ui-prefs";
import { openLink } from "@thock/workbench/features/site/open-link";
import { GhConfirm, UseGhButton, useGhLogin } from "../views/tracker/GhLogin";
import { errorKey } from "../views/tracker/errors";
import { NEEDS_GH, useMine } from "./mine";

/** The states worth a colour; the word is always there too. */
const STATE_TONE: Partial<Record<GithubPullState, string>> = {
  asksReview: "text-warning",
  checksFailed: "text-error",
  changesRequested: "text-error",
  approved: "text-success",
};

/**
 * Two panels under the projects: the open pull requests and the open issues
 * that concern the user, in every repository. Folded at first; GitHub is read
 * when one is opened or refreshed, and once at startup if one was left open.
 */
export function GithubPanels({ onOpened }: { onOpened?: () => void }) {
  const { t } = useTranslation();
  const { sidebarPulls, sidebarIssues } = useUiPrefs();
  const { data, read, forget } = useMine();
  const login = useGhLogin((enabled) => {
    if (!enabled) forget();
    // Without the login the read says so, asking GitHub nothing.
    void read();
  });

  const leftOpen = sidebarPulls || sidebarIssues;
  useEffect(() => {
    const { data: known, error } = useMine.getState();
    if (leftOpen && !known && !error) void read();
    // Only what was open when the sidebar appeared: a click reads by itself.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const toggle = (key: "sidebarPulls" | "sidebarIssues", open: boolean) => {
    setUiPref(key, open);
    if (open) void read();
  };

  return (
    <div className="shrink-0 px-2 pt-3 pb-1">
      <Panel
        icon="pullRequest"
        name={t("shell.github.pulls")}
        empty={t("shell.github.noPulls")}
        list={data?.pulls}
        open={sidebarPulls}
        onToggle={(open) => toggle("sidebarPulls", open)}
        login={login}
        row={(pull) => <Row key={pull.url} item={pull} state={pull.state} onOpened={onOpened} />}
      />
      <Panel
        icon="issue"
        name={t("shell.github.issues")}
        empty={t("shell.github.noIssues")}
        list={data?.issues}
        open={sidebarIssues}
        onToggle={(open) => toggle("sidebarIssues", open)}
        login={login}
        row={(issue) => <Row key={issue.url} item={issue} onOpened={onOpened} />}
      />
      <GhConfirm login={login} />
    </div>
  );
}

function Panel<T>(props: {
  icon: IconName;
  name: string;
  empty: string;
  list: GithubMyList<T> | undefined;
  open: boolean;
  onToggle: (open: boolean) => void;
  login: ReturnType<typeof useGhLogin>;
  row: (item: T) => ReactNode;
}) {
  const { t } = useTranslation();
  const { list, open, login } = props;
  const { loading, error, read } = useMine();
  const refresh = useActionFeedback({ spin: true });
  const body = useId();
  const onRefresh = () => {
    let ok = false;
    void refresh.start(async () => {
      ok = await read();
    }, () => !ok);
  };
  return (
    <section aria-label={props.name}>
      <div className="group flex h-8 items-center rounded-md text-ui text-fg-2 transition-colors duration-(--k-dur-instant) hover:bg-hover hover:text-fg-1">
        <PlainButton
          aria-expanded={open}
          aria-controls={open ? body : undefined}
          onClick={() => props.onToggle(!open)}
          className="flex h-full min-w-0 flex-1 cursor-pointer items-center gap-2 pl-2 text-left"
        >
          <Icon name={props.icon} className="shrink-0 text-fg-3 group-hover:text-fg-1" />
          <span className="truncate">{props.name}</span>
          {list && (
            <span className="text-small text-fg-3 tabular-nums">
              {list.items.length}
              {list.partial && "+"}
            </span>
          )}
          <Icon
            name="expand"
            size="inline"
            className={kx("shrink-0 text-fg-3 transition-transform duration-(--k-dur-base) ease-(--k-ease) motion-reduce:transition-none", open && "rotate-90")}
          />
        </PlainButton>
        {open && error !== NEEDS_GH && (
          <PlainButton
            aria-label={t("shell.github.refresh", { name: props.name })}
            title={t("shell.github.refresh", { name: props.name })}
            disabled={loading || refresh.feedback === "running"}
            onClick={onRefresh}
            className="mr-1 flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-fg-3 hover:text-fg-1"
          >
            <ActionFeedbackIcon icon={RefreshCw} feedback={refresh.feedback} spin />
          </PlainButton>
        )}
      </div>
      {open && (
        <div id={body} className="max-h-[26vh] overflow-y-auto pb-1">
          {error === NEEDS_GH ? (
            <NoLogin login={login} />
          ) : (
            error && (
              <p role="alert" className="py-1 pr-2 pl-8 text-small text-error">
                {t(errorKey(error))}
              </p>
            )
          )}
          {login.error && (
            <p role="alert" className="py-1 pr-2 pl-8 text-small text-error">
              {t(errorKey(login.error))}
            </p>
          )}
          {!list && loading && <p className="py-1 pl-8 text-small text-fg-3">{t("shell.github.reading")}</p>}
          {list && list.items.length === 0 && !list.partial && <p className="py-1 pl-8 text-small text-fg-3">{props.empty}</p>}
          {list && list.items.length > 0 && <ul role="list">{list.items.map(props.row)}</ul>}
          {list?.partial && <p className="py-1 pr-2 pl-8 text-small text-fg-3">{t("shell.github.partial")}</p>}
          {list && login.gh?.enabled && (
            <PlainButton
              title={t("views.tracker.ghOnHelp")}
              onClick={() => login.set(false)}
              className="h-7 cursor-pointer rounded-md pr-2 pl-8 text-small text-fg-3 hover:bg-hover hover:text-fg-2"
            >
              {t("views.tracker.ghStop")}
            </PlainButton>
          )}
        </div>
      )}
    </section>
  );
}

/** Why there is nothing to read, and the way out. */
function NoLogin({ login }: { login: ReturnType<typeof useGhLogin> }) {
  const { t } = useTranslation();
  const { gh } = login;
  if (!gh) return null;
  if (!gh.available) return <p className="py-1 pr-2 pl-8 text-small text-fg-3">{t("shell.github.noGh")}</p>;
  return (
    <div className="flex flex-col items-start gap-2 py-1 pr-2 pl-8 text-small text-fg-3">
      <p>{gh.enabled ? t("shell.github.signedOut") : t("shell.github.needsGh")}</p>
      {!gh.enabled && <UseGhButton login={login} />}
    </div>
  );
}

function Row({ item, state, onOpened }: { item: GithubMyIssue; state?: GithubPullState; onOpened?: () => void }) {
  const { t } = useTranslation();
  const word = state && state !== "open" ? t(`shell.github.state.${state}`) : null;
  return (
    <li>
      <PlainButton
        title={`${item.title}\n${item.repo} #${item.number}`}
        onClick={(e) => {
          if (openLink(item.url, e)) onOpened?.();
        }}
        className="flex w-full cursor-pointer flex-col rounded-md py-1 pr-2 pl-8 text-left hover:bg-hover"
      >
        <span className="w-full truncate text-ui text-fg-1">{item.title}</span>
        <span className="flex w-full gap-1 text-small text-fg-3">
          <span className="min-w-0 truncate">{item.repo.split("/")[1]}</span>
          <span className="shrink-0">#{item.number}</span>
          {word && <span className={kx("shrink-0", STATE_TONE[state!])}>· {word}</span>}
          <span className="ml-auto shrink-0 pl-1 tabular-nums">{relativeTime(Date.parse(item.updatedAt))}</span>
        </span>
      </PlainButton>
    </li>
  );
}
