import { useEffect, useMemo, type KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";
import type { Artifact, SessionMeta } from "@thock/ipc";
import { sessionTitle } from "@thock/ipc/session-title";
import { useArtifacts } from "@thock/chat/features/chat/artifact-panel/store";
import { relativeTime } from "@thock/i18n/relative-time";
import { Item, ItemFact, ItemFacts, ItemHead, ItemIcon, ItemTitle } from "@thock/ui/kit/item";
import { sidebarListKey } from "../sidebar/list-keys";

/** The pages the AI made, last changed first. One opens beside the chat that
 *  made it, where it can be changed by asking. */
export function ArtifactList({ sessionById, onOpen }: { sessionById: ReadonlyMap<string, SessionMeta>; onOpen: (item: Artifact) => void }) {
  const { t } = useTranslation();
  const items = useArtifacts((s) => s.items);
  const loaded = useArtifacts((s) => s.loaded);
  useEffect(() => void useArtifacts.getState().load(), []);
  const list = useMemo(() => Object.values(items).sort((a, b) => b.updatedAt - a.updatedAt), [items]);
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    if (sidebarListKey(event.currentTarget, event.target as HTMLElement, event.key)) event.preventDefault();
  };
  return (
    <nav aria-label={t("shell.artifacts")} className="flex h-full min-h-0 flex-col px-2 pt-2" onKeyDown={onKeyDown}>
      <h2 className="flex h-9 shrink-0 items-center px-2 text-ui font-semibold text-fg-1">{t("shell.artifacts")}</h2>
      {loaded && list.length === 0 && <p className="px-2 py-2 text-ui text-panel-dim">{t("views.artifacts.emptyBody")}</p>}
      <ul role="list" className="mt-1.5 flex min-h-0 flex-1 flex-col gap-[3px] overflow-y-auto pb-6 [mask-image:linear-gradient(to_top,transparent,#000_24px)]">
        {list.map((item) => {
          const session = item.session ? sessionById.get(item.session) : undefined;
          const project = item.workspace?.split(/[\\/]/).pop();
          return (
            <li key={item.path} className="shrink-0">
              <Item
                size="tall"
                data-nav-row="artifact"
                title={[item.path, relativeTime(item.updatedAt)].join("\n")}
                onClick={() => onOpen(item)}
              >
                <ItemHead>
                  <ItemIcon name="artifact" />
                  <ItemTitle>{item.title}</ItemTitle>
                </ItemHead>
                <ItemFacts>
                  {project && <ItemFact icon="project" text={project} first />}
                  {item.missing ? <span className="truncate">{t("views.artifacts.missingShort")}</span> : session && <span className="min-w-0 truncate">{sessionTitle(session, t("chat.untitledSession"))}</span>}
                </ItemFacts>
              </Item>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
