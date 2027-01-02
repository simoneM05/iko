import { useTranslation } from "react-i18next";
import { relativeTime } from "@thock/i18n/relative-time";
import Network from "@thock/ui/icons/network";
import Tag from "@thock/ui/icons/tag";
import { ItemIcon } from "@thock/ui/kit/item";
import { Icon } from "@thock/ui/kit/primitives";
import { Row, Shelf, ShelfButton } from "./page-rows";
import { readingKey, type Reading } from "./reading";
import type { ShownRepo } from "./GitPage";

const MARK = "size-[15px] shrink-0";

/** What is looked for now and then: the tree, the stashes, the
 *  tags. Always in sight under the branches; of more projects, each
 *  row names its own. */
export function GitShelf({ repos, now, open }: { repos: readonly ShownRepo[]; now: Reading | null; open: (what: Reading) => void }) {
  const { t } = useTranslation();
  const key = now && readingKey(now.from ?? now);
  const isOpen = (what: Reading) => readingKey(what) === key;
  const many = repos.length > 1;
  const inTree = (home: string) => now?.kind === "log" && now.of === "all" && now.repo.home === home;
  const stashes = repos.flatMap((one) => one.data.stashes.map((stash) => ({ ...one, stash }))).sort((a, b) => b.stash.createdAt - a.stash.createdAt);
  const tags = repos.flatMap((one) => one.data.model.tags.map((tag) => ({ ...one, ...tag }))).sort((a, b) => b.commit.authoredAt - a.commit.authoredAt);
  const when = (at: number) => <span>{relativeTime(at)}</span>;
  const tree = <Network aria-hidden className={MARK} />;
  return (
    <div className="k-thin-scroll -mx-2 max-h-1/2 shrink-0 overflow-y-auto border-t border-line-subtle px-2 py-1.5">
      {many ? (
        <Shelf icon={tree} title={t("gitPanel.graph")}>
          <div className="pl-[23px]">
            {repos.map(({ project, data }) => <ShelfButton key={data.home} title={project} opened={inTree(data.home)} onOpen={data.commands.graph} />)}
          </div>
        </Shelf>
      ) : repos.map(({ data }) => <ShelfButton key={data.home} icon={tree} title={t("gitPanel.graph")} opened={inTree(data.home)} onOpen={data.commands.graph} />)}
      {stashes.length > 0 && (
        <Shelf icon={<Icon name="archive" className={MARK} />} title={t("gitPanel.stashes")} count={stashes.length}>
          <ul>
            {stashes.map(({ project, data, stash }) => {
              const branch = data.repo.held.find((each) => each.name === stash.branch) ?? { name: stash.branch ?? "" };
              const what: Reading = { repo: data.repo, branch, kind: "stash", stash };
              return <Row key={`${data.home} ${stash.id}`} label={stash.message || t("git.stash")} mark={<ItemIcon name="archive" />} project={many ? project : stash.branch ?? undefined} end={when(stash.createdAt)} opened={isOpen(what)} entries={() => data.commands.stashEntries(stash)} onOpen={() => open(what)} />;
            })}
          </ul>
        </Shelf>
      )}
      {tags.length > 0 && (
        <Shelf icon={<Tag aria-hidden className={MARK} />} title={t("gitPanel.tags")} count={tags.length}>
          <ul>
            {tags.map(({ project, data, name, commit }) => {
              const what: Reading = { repo: data.repo, branch: { name: "" }, kind: "commit", commit };
              return <Row key={`${data.home} ${name}`} label={name} mark={<ItemIcon name="tag" />} project={many ? project : undefined} end={when(commit.authoredAt)} opened={isOpen(what)} entries={() => data.commands.tagEntries(name, commit)} onOpen={() => open(what)} />;
            })}
          </ul>
        </Shelf>
      )}
    </div>
  );
}
