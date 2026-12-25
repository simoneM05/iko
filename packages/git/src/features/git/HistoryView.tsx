import { memo, useDeferredValue, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import ArrowUp from "lucide-react/dist/esm/icons/arrow-up";
import Copy from "lucide-react/dist/esm/icons/copy";
import ExternalLink from "lucide-react/dist/esm/icons/external-link";
import GitBranch from "lucide-react/dist/esm/icons/git-branch";
import Tag from "lucide-react/dist/esm/icons/tag";
import { PlainButton } from "@thock/ui/components/base/buttons/plain-button";
import { Button, kx } from "@thock/ui/kit/primitives";
import { clockOptions } from "@thock/ui/kit/clock";
import { relativeTime } from "@thock/i18n/relative-time";
import { ipc, type CommitInfo, type CommitLog, type CommitRef, type GitStatus } from "@thock/ipc";
import { copyText } from "@thock/ipc/clipboard";
import { errorText } from "@thock/ipc/errors";
import { openExternal } from "@thock/ipc/platform";
import { NewBranchForm } from "./BranchControl";
import { CommitFileList } from "./CommitFileList";
import { commitGraph, type GraphRow } from "./commit-graph";
import { GraphCell, GraphRest, graphWidth } from "./CommitGraph";
import { SearchField } from "./SearchField";
import { useGitStore } from "./store";

const PAGE = 60;
/** The backend gives no more in one log. */
const MAX_COMMITS = 1000;
const ROW_HEIGHT = 46;

interface HistoryViewProps {
  repoPath: string;
  /** Read again when the repository was: a commit, a pull, a checkout, the
   *  end of a turn. Never on a timer. */
  status: GitStatus | undefined;
  busy: boolean;
  run: (key: string, action: () => Promise<unknown>) => void;
}

/** The commits, newest first, with everything git keeps about each. */
export function HistoryView({ repoPath, status, busy, run }: HistoryViewProps) {
  const { t } = useTranslation();
  const [all, setAll] = useState(false);
  const [query, setQuery] = useState("");
  const asked = useDeferredValue(query.trim());
  const [limit, setLimit] = useState(PAGE);
  const [log, setLog] = useState<CommitLog | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);

  useEffect(() => {
    let stale = false;
    ipc.gitLog(repoPath, limit, all, asked).then(
      (next) => {
        if (stale) return;
        setLog(next);
        setError(null);
      },
      (err: unknown) => !stale && setError(errorText(err)),
    );
    return () => {
      stale = true;
    };
  }, [repoPath, status, all, asked, limit]);

  const commits = log?.commits;
  // Commits found by a search do not follow one another: no lines to draw.
  const graph = useMemo(() => (commits && asked === "" ? commitGraph(commits) : null), [commits, asked]);
  const width = useMemo(() => (graph ? graphWidth(graph) : 0), [graph]);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex h-11 shrink-0 items-center gap-1 px-2">
        <SearchField value={query} onChange={(next) => { setQuery(next); setLimit(PAGE); }} label={t("git.searchCommits")} />
        <Button
          variant="ghost"
          active={all}
          aria-pressed={all}
          title={t("git.allBranchesHint")}
          onClick={() => { setAll(!all); setLimit(PAGE); }}
        >
          <GitBranch aria-hidden className="size-3.5" />
          {t("git.allBranches")}
        </Button>
      </div>
      {error && <p role="alert" className="px-4 py-2 text-small text-error">{error}</p>}
      {commits?.length === 0 ? (
        <p className="flex flex-1 items-center justify-center p-4 text-center text-ui text-fg-3">
          {t(asked === "" ? "git.noCommits" : "git.noMatchingCommits")}
        </p>
      ) : commits ? (
        <ul className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pb-2">
          {commits.map((commit, index) => (
            <CommitRow
              key={commit.id}
              repoPath={repoPath}
              commit={commit}
              row={graph?.[index]}
              graphWidth={width}
              webUrl={log?.webUrl}
              isOpen={openId === commit.id}
              onToggle={setOpenId}
              busy={busy}
              run={run}
            />
          ))}
          {log?.more && limit < MAX_COMMITS && (
            <li className="flex justify-center pt-2">
              <Button variant="ghost" onClick={() => setLimit(limit + PAGE)}>{t("git.olderCommits")}</Button>
            </li>
          )}
        </ul>
      ) : (
        !error && <p className="flex flex-1 items-center justify-center text-ui text-fg-3">{t("common.loading")}</p>
      )}
    </div>
  );
}

const CommitRow = memo(function CommitRow({ repoPath, commit, row, graphWidth: width, webUrl, isOpen, onToggle, busy, run }: {
  repoPath: string;
  commit: CommitInfo;
  row: GraphRow | undefined;
  graphWidth: number;
  webUrl: string | undefined;
  isOpen: boolean;
  onToggle: (id: string | null) => void;
  busy: boolean;
  run: HistoryViewProps["run"];
}) {
  const { t } = useTranslation();
  return (
    // Rows out of sight are not laid out.
    <li style={isOpen ? undefined : { contentVisibility: "auto", containIntrinsicHeight: ROW_HEIGHT }}>
      <PlainButton
        aria-expanded={isOpen}
        onClick={() => onToggle(isOpen ? null : commit.id)}
        style={{ height: ROW_HEIGHT }}
        className={kx(
          "flex w-full cursor-pointer items-center gap-2 rounded-lg px-2 text-left transition-colors duration-(--k-dur-instant) hover:bg-hover",
          isOpen && "bg-selected",
        )}
      >
        {row && <GraphCell row={row} width={width} height={ROW_HEIGHT} hollow={commit.unpushed} />}
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="flex min-w-0 items-center gap-1.5">
            <span className="min-w-0 flex-1 truncate text-ui text-fg-1">{commit.summary || t("git.noMessage")}</span>
            {commit.refs.length > 0 && <RefBadge of={commit.refs[0]} short />}
            {commit.refs.length > 1 && <span className="k-tnum shrink-0 text-caption text-fg-3">+{commit.refs.length - 1}</span>}
          </span>
          <span className="flex min-w-0 items-center gap-1.5 text-caption text-fg-3">
            <span className="truncate">{commit.author}</span>
            <span aria-hidden>·</span>
            <span className="shrink-0">{relativeTime(commit.authoredAt)}</span>
            {commit.unpushed && (
              <span title={t("git.unpushed")} className="flex shrink-0 items-center">
                <ArrowUp aria-label={t("git.unpushed")} className="size-3" />
              </span>
            )}
            <span className="ml-auto shrink-0 font-code">{commit.id.slice(0, 7)}</span>
          </span>
        </span>
      </PlainButton>
      {isOpen && (
        <div className="flex gap-2 pl-2">
          {row && <GraphRest open={row.open} width={width} />}
          <div className="min-w-0 flex-1 pt-1 pb-3">
            <CommitDetail repoPath={repoPath} commit={commit} webUrl={webUrl} busy={busy} run={run} />
          </div>
        </div>
      )}
    </li>
  );
});

function RefBadge({ of, short = false }: { of: CommitRef; short?: boolean }) {
  const Icon = of.kind === "tag" ? Tag : GitBranch;
  return (
    <span
      title={of.name}
      className={kx(
        "flex h-4.5 items-center gap-1 rounded px-1.5 font-code text-caption",
        short ? "max-w-28 shrink-0" : "max-w-full",
        of.kind === "head" ? "bg-fg-1 text-sheet" : "bg-raised text-fg-2",
      )}
    >
      <Icon aria-hidden className="size-2.5 shrink-0" />
      <span className="truncate">{of.name}</span>
    </span>
  );
}

function CommitDetail({ repoPath, commit, webUrl, busy, run }: {
  repoPath: string;
  commit: CommitInfo;
  webUrl: string | undefined;
  busy: boolean;
  run: HistoryViewProps["run"];
}) {
  const { t, i18n } = useTranslation();
  const [branchName, setBranchName] = useState<string | null>(null);
  const when = (ms: number) => new Date(ms).toLocaleString(i18n.language, { dateStyle: "long", timeStyle: "short", ...clockOptions() });
  const facts: [string, string][] = [
    [t("git.author"), `${commit.author} <${commit.email}>`],
    [t("git.date"), when(commit.authoredAt)],
    ...(commit.committer ? [[t("git.committer"), `${commit.committer}, ${when(commit.committedAt)}`] as [string, string]] : []),
    [t("git.commitId"), commit.id],
    ...(commit.parents.length > 0
      ? [[t("git.parents", { count: commit.parents.length }), commit.parents.map((id) => id.slice(0, 7)).join(", ")] as [string, string]]
      : []),
  ];
  return (
    <>
      <div className="flex flex-col gap-2 px-2 select-text">
        <p className="text-ui font-medium break-words text-fg-1">{commit.summary}</p>
        {commit.body && <p className="text-small break-words whitespace-pre-wrap text-fg-2">{commit.body}</p>}
        {commit.refs.length > 0 && (
          <div className="flex flex-wrap gap-1">
            {commit.refs.map((of) => <RefBadge key={`${of.kind}:${of.name}`} of={of} />)}
          </div>
        )}
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-small">
          {facts.map(([name, value]) => (
            <div key={name} className="contents">
              <dt className="text-fg-3">{name}</dt>
              <dd className="min-w-0 break-words text-fg-1">{value}</dd>
            </div>
          ))}
        </dl>
      </div>
      {branchName === null ? (
        <div className="my-1.5 flex flex-wrap">
          <Button
            variant="ghost"
            size="sm"
            onClick={() =>
              run("copy-id", async () => {
                if (!(await copyText(commit.id))) throw new Error(t("files.opFailed", { message: t("git.copyId") }));
              })
            }
          >
            <Copy aria-hidden className="size-3.5" />
            {t("git.copyId")}
          </Button>
          <Button variant="ghost" size="sm" onClick={() => setBranchName("")}>
            <GitBranch aria-hidden className="size-3.5" />
            {t("git.branchFromHere")}
          </Button>
          {webUrl && !commit.unpushed && (
            <Button variant="ghost" size="sm" onClick={() => openExternal(`${webUrl}/commit/${commit.id}`)}>
              <ExternalLink aria-hidden className="size-3.5" />
              GitHub
            </Button>
          )}
        </div>
      ) : (
        <div className="my-1.5 px-2">
          <NewBranchForm
            name={branchName}
            busy={busy}
            onNameChange={setBranchName}
            onSubmit={(name) =>
              run("createBranch", async () => {
                await useGitStore.getState().branchAt(repoPath, name, commit.id);
                setBranchName(null);
              })
            }
            onCancel={() => setBranchName(null)}
          />
        </div>
      )}
      <CommitFileList repoPath={repoPath} id={commit.id} />
    </>
  );
}
