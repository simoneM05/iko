import { PlainButton } from "@thock/ui/components/base/buttons/plain-button";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import type { AiChatRepoSection, AiChatThread } from "@thock/chat/components/application/ai-chat/sidebar-types";
import { useGitStore } from "@thock/git/features/git/store";
import { EngineIcon } from "@thock/ui/components/foundations/icons/engine-icon";
import { Icon, kx } from "@thock/ui/kit/primitives";
import { EmptyState, PageFrame } from "./PageFrame";

interface Row {
  thread: AiChatThread;
  project: string;
}

/**
 * In progress: what is moving right now, from data Thock already has —
 * conversations waiting for you or still working, and projects with changes
 * not yet committed. Nothing is fetched to build it.
 */
export function WipPage(props: {
  sections: AiChatRepoSection[];
  waitingIds: ReadonlySet<string>;
  onSelectConversation: (id: string) => void;
}) {
  const { t } = useTranslation();
  const statusByWorkspace = useGitStore((s) => s.statusByWorkspace);
  const { waiting, working, dirty } = useMemo(() => {
    const waiting: Row[] = [];
    const working: Row[] = [];
    const dirty: Array<{ label: string; count: number; branch?: string }> = [];
    for (const section of props.sections) {
      for (const repo of [...section.repos, ...section.repos.flatMap((r) => r.worktrees ?? [])]) {
        for (const thread of repo.threads) {
          if (!thread.id) continue;
          if (props.waitingIds.has(thread.id)) waiting.push({ thread, project: repo.label });
          else if (thread.streaming) working.push({ thread, project: repo.label });
        }
        const status = repo.path ? statusByWorkspace[repo.path] : undefined;
        const count = status ? status.staged.length + status.unstaged.length + status.untracked.length : 0;
        if (count > 0) dirty.push({ label: repo.label, count, branch: status?.branch ?? undefined });
      }
    }
    return { waiting, working, dirty };
  }, [props.sections, props.waitingIds, statusByWorkspace]);

  const nothing = waiting.length + working.length + dirty.length === 0;
  return (
    <PageFrame title={t("shell.wip")} subtitle={t("views.wip.subtitle")}>
      {nothing && <EmptyState icon={<Icon name="wip" size="empty" />} title={t("views.wip.emptyTitle")} body={t("views.wip.emptyBody")} />}
      {waiting.length > 0 && <ThreadList title={t("shell.waitingForYou")} rows={waiting} icon="waiting" onSelect={props.onSelectConversation} />}
      {working.length > 0 && <ThreadList title={t("views.wip.working")} rows={working} icon="working" onSelect={props.onSelectConversation} />}
      {dirty.length > 0 && (
        <section className="flex flex-col gap-1">
          <h2 className="text-small font-medium text-fg-3">{t("views.wip.uncommitted")}</h2>
          <ul role="list" className="rounded-lg border">
            {dirty.map((d) => (
              <li key={d.label} className="flex h-10 items-center gap-2 border-b px-3 text-ui last:border-b-0">
                <Icon name="changes" className="text-fg-3" />
                <span className="min-w-0 flex-1 truncate text-fg-1">{d.label}</span>
                {d.branch && <span className="truncate font-code text-small text-fg-3">{d.branch}</span>}
                <span className="k-tnum text-small text-fg-3">{t("views.wip.files", { count: d.count })}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </PageFrame>
  );
}

function ThreadList(props: { title: string; rows: Row[]; icon: "waiting" | "working"; onSelect: (id: string) => void }) {
  return (
    <section className="flex flex-col gap-1">
      <h2 className="text-small font-medium text-fg-3">{props.title}</h2>
      <ul role="list" className="rounded-lg border">
        {props.rows.map(({ thread, project }) => (
          <li key={thread.id} className="border-b last:border-b-0">
            <PlainButton
              onClick={() => thread.id && props.onSelect(thread.id)}
              className="k-press flex h-10 w-full cursor-pointer items-center gap-2 px-3 text-left text-ui transition-colors duration-(--k-dur-instant) hover:bg-hover"
            >
              <Icon name={props.icon} className={kx("text-fg-3", props.icon === "working" && "animate-spin")} />
              {thread.engine && <EngineIcon engine={thread.engine as never} size={14} />}
              <span className="min-w-0 flex-1 truncate text-fg-1">{thread.label}</span>
              <span className="truncate text-small text-fg-3">{project}</span>
              <span className="k-tnum w-10 text-right text-small text-fg-3">{thread.time}</span>
            </PlainButton>
          </li>
        ))}
      </ul>
    </section>
  );
}
