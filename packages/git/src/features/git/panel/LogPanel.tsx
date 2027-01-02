import { useEffect, useMemo, useState, type MouseEvent } from "react";
import { useTranslation } from "react-i18next";
import { ipc, type CommitInfo } from "@thock/ipc";
import { errorText } from "@thock/ipc/errors";
import { relativeTime } from "@thock/i18n/relative-time";
import { openMenu } from "@thock/ui/components/menu-host";
import { Button, IconButton, kx } from "@thock/ui/kit/primitives";
import { commitGraph, type GraphRow } from "../commit-graph";
import { GraphCell, graphWidth, laneColor } from "../CommitGraph";
import { SearchField } from "../SearchField";
import { AuthorAvatar } from "./AuthorAvatar";
import { under, useGitCommands } from "./commands";
import { read, type Reading } from "./reading";
import { tipOf } from "./repo-model";
import { RefNames } from "./RefNames";
import { useHistory } from "./use-history";
import { WINDOW_TOP } from "./GitWindow";
import { CloseWindow } from "./WindowButtons";

const ROW = 38;
const NONE: readonly CommitInfo[] = [];
type Log = Extract<Reading, { kind: "log" }>;

/** The commits of a file, or the places a branch has been: asked for once more
 *  when the repository was read again. */
function useListed({ repo, branch, ...what }: Log): { list: readonly CommitInfo[] | null; error: string | null } {
  const [state, setState] = useState<{ list: readonly CommitInfo[] | null; error: string | null }>({ list: null, error: null });
  const path = branch.path ?? repo.home;
  const file = what.of === "file" ? what.file : null;
  const asks = file !== null || what.of === "reflog";
  useEffect(() => {
    if (!asks) return;
    let stale = false;
    const asked = file !== null ? ipc.gitFileLog(path, file) : ipc.gitReflog(path).then((entries) => entries.map(({ id, text, at }): CommitInfo => ({ id, summary: text, body: "", author: "", email: "", authoredAt: at, committedAt: at, parents: [], refs: [], unpushed: false })));
    asked.then((list) => !stale && setState({ list, error: null }), (error: unknown) => !stale && setState({ list: null, error: errorText(error) }));
    return () => {
      stale = true;
    };
  }, [asks, path, file, repo]);
  return state;
}

/** A list of commits, one on each line, as GitHub and every Git program write
 *  it: the graph, the title with the names that are there, who, the hash, when. */
export function LogPanel({ reading, onClose }: { reading: Log; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const { repo, branch, of } = reading;
  const commands = useGitCommands(repo);
  const [typed, setTyped] = useState("");
  const searches = of === "all";
  const query = typed.trim();
  const history = useHistory({ repoPath: repo.home, status: repo, visible: searches, query });
  const listed = useListed(reading);
  const all = history.log?.commits ?? (query ? NONE : repo.commits);
  const commits = useMemo(() => {
    return searches ? all : (listed.list ?? NONE);
  }, [searches, listed.list, all]);
  const graph = useMemo((): GraphRow[] | null => (searches && !query ? commitGraph([...commits], tipOf(repo.commits, repo.base)?.id) : null), [searches, query, commits, repo]);
  const width = graph ? graphWidth(graph) : 0;
  const title = of === "all" ? t("gitPanel.graph") : of === "file" ? t("gitPanel.fileHistory") : `${t("gitPanel.reflog")}: ${branch.name}`;
  const error = searches ? history.error : listed.error;
  const loading = searches ? history.log === null && !query : listed.list === null;
  const open = (commit: CommitInfo) => read({ repo, branch, kind: "commit", commit, from: { ...reading } });
  const entries = of === "all" ? commands.repoEntries().filter((entry) => entry === "separator" || entry.id !== "graph") : [];
  return (
    <section aria-label={title} className="@container flex min-h-0 min-w-0 flex-1 flex-col">
      <header {...WINDOW_TOP} className="flex h-14 shrink-0 items-center gap-2 pr-2.5 pl-4">
        {reading.from && <IconButton icon="back" size="sm" className="-ml-2" label={t("gitPanel.back")} onClick={() => read(reading.from!)} />}
        <h2 className="min-w-0 truncate text-ui font-semibold text-fg-1" title={title}>{title}</h2>
        {of === "file" && <span className="min-w-0 truncate text-ui text-fg-3">{reading.file}</span>}
        <span className="ml-auto flex min-w-0 shrink items-center gap-1">
          {searches && <div className="flex w-[180px] min-w-0"><SearchField value={typed} onChange={setTyped} label={t("gitPanel.findCommits")} /></div>}
          {entries.length > 0 && <IconButton icon="more" size="sm" label={t("git.moreActions")} onClick={(event: MouseEvent<HTMLElement>) => openMenu(under(event), title, entries)} />}
          <CloseWindow onClose={onClose} />
        </span>
      </header>
      <div className="k-thin-scroll min-h-0 flex-1 overflow-y-auto px-2 pb-3">
        {error && <p role="alert" className="px-2 py-3 text-ui text-error">{error}</p>}
        {!error && commits.length === 0 && <p className="px-2 py-3 text-ui text-fg-3">{t(loading ? "common.loading" : "gitPanel.noMatch")}</p>}
        <ul>
          {commits.map((commit, at) => (
            <li key={`${commit.id} ${at}`} style={{ contentVisibility: "auto", containIntrinsicHeight: ROW }}>
              <button
                type="button"
                onClick={() => open(commit)}
                onContextMenu={(event) => openMenu(event, commit.summary, commands.commitEntries(commit, branch, of === "all" ? commit.refs.filter((ref) => ref.kind === "head" || ref.kind === "branch").map((ref) => ref.name) : []))}
                style={{ height: ROW }}
                className="group/row flex w-full cursor-pointer items-center gap-3 rounded-[9px] px-2 text-left text-ui hover:bg-hover"
              >
                {graph && <GraphCell row={graph[at]!} width={width} height={ROW} hollow={commit.unpushed} />}
                <span className="flex min-w-0 flex-1 items-center gap-2">
                  <RefNames commit={commit} color={graph ? laneColor(graph[at]!.lane) : undefined} className="max-w-[45%] shrink-0" />
                  <span className={kx("min-w-0 truncate", commit.parents.length > 1 ? "text-fg-3" : "text-fg-1")}>{commit.summary || t("git.noMessage")}</span>
                </span>
                {commit.author && (
                  <span className="flex w-[120px] shrink-0 items-center gap-1.5 text-fg-3 @max-[640px]:hidden">
                    <AuthorAvatar name={commit.author} email={commit.email} /><span className="truncate">{commit.author}</span>
                  </span>
                )}
                <span className="w-[62px] shrink-0 font-code text-[12.5px] text-fg-3">{commit.id.slice(0, 7)}</span>
                <span className="w-[62px] shrink-0 text-right text-fg-3" title={new Date(commit.authoredAt).toLocaleString(i18n.language)}>{relativeTime(commit.authoredAt)}</span>
              </button>
            </li>
          ))}
        </ul>
        {searches && history.log?.more && <Button variant="ghost" className="mt-1" onClick={history.loadMore}>{t("git.olderCommits")}</Button>}
      </div>
      {commands.dialogs}
    </section>
  );
}
