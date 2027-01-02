import { copyText } from "@thock/ipc/clipboard";
import { openMenu } from "@thock/ui/components/menu-host";
import { useCallback, useEffect, useMemo, useRef, type KeyboardEvent, type MouseEvent, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import type { AiChatRepo, AiChatRepoSection } from "@thock/chat/components/application/ai-chat/sidebar-types";
import { chatsOf, chatState, moveAmong } from "@thock/chat/features/chat/sidebar-order";
import { PlainButton } from "@thock/ui/components/base/buttons/plain-button";
import { Item, ItemTitle, itemVariants } from "@thock/ui/kit/item";
import { Icon, IconButton, kx } from "@thock/ui/kit/primitives";
import { useChatSelection } from "@thock/workbench/features/select/selection";
import { PickAll } from "./choosing";
import { sidebarListKey } from "./list-keys";
import { orderAttributes, useReorder, type OrderItem, type Reorder } from "./reorder";
import { chatsInScope, isFound, scopedRepo } from "./scope";
import { useLooking } from "@thock/workbench/looking";

/**
 * Whose chats the list shows: all the projects, or the one the user went into.
 * A click lists the projects in the place of the chats.
 */
export function ScopeSwitch({ sections, scope, open, onToggle, onAddProject, onProjectMenu }: {
  sections: AiChatRepoSection[];
  scope: string;
  open: boolean;
  onToggle: () => void;
  onAddProject: () => void;
  onProjectMenu: (event: MouseEvent, workspaceId: string) => void;
}) {
  const { t } = useTranslation();
  const choosing = useChatSelection((s) => s.on);
  const agents = useLooking((s) => s.agents);
  const inside = scopedRepo(sections, scope);
  const id = inside?.repo.id;
  const name = inside ? (inside.parent ? `${inside.parent.label} / ${inside.repo.label}` : inside.repo.label) : t("shell.allProjects");
  const threads = useMemo(() => chatsInScope(sections, id ?? "", agents).map((chat) => chat.thread), [sections, id, agents]);
  return (
    <div className={kx(itemVariants(), "mb-0.5")} onContextMenu={(e) => id ? onProjectMenu(e, id) : openMenu(e, name, [
        { id: "choose", label: t("menu.chooseProject"), icon: <Icon name="project" size="inline" />, onSelect: onToggle },
        { id: "add", label: t("shell.addProject"), icon: <Icon name="addProject" size="inline" />, onSelect: onAddProject },
      ])}>
      <PlainButton
        data-scope={id ?? ""}
        aria-expanded={open}
        title={inside?.repo.originalLabel ?? inside?.repo.path}
        onClick={onToggle}
        className="flex h-full min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-[10px] px-2 text-left text-ui font-semibold text-fg-1"
      >
        <RepoMark repo={inside?.repo} />
        <span className="min-w-0 flex-1 truncate">{name}</span>
        <Icon name="collapse" size="inline" className={kx("shrink-0 text-panel-dim transition-transform duration-(--k-dur-base) ease-(--k-ease)", open && "rotate-180")} />
      </PlainButton>
      {choosing && <PickAll threads={threads} name={name} />}
    </div>
  );
}

function RepoMark({ repo }: { repo?: AiChatRepo }) {
  if (!repo) return <Icon name="allProjects" className="size-[13px] shrink-0 text-panel-dim" />;
  if (repo.worktree) return <Icon name="branch" className="size-[13px] shrink-0 text-panel-dim" />;
  return <Icon name="project" className="size-[13px] shrink-0 text-panel-dim" />;
}

/** The field that takes the place of "New thread" while the projects are listed. */
export function ProjectField({ query, onQuery, list, onClose }: {
  query: string;
  onQuery: (query: string) => void;
  /** Where the projects are: the arrows go there, Enter takes the first. */
  list: RefObject<HTMLElement | null>;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => field.current?.focus({ preventScroll: true }), []);
  const label = t("shell.goToProject");
  return (
    <div className={kx(itemVariants({ tone: "filled" }), "pr-1 pl-2")}>
      <Icon name="project" className="size-[13px] shrink-0 text-panel-dim" />
      <input
        ref={field}
        aria-label={label}
        placeholder={label}
        value={query}
        autoComplete="off"
        spellCheck={false}
        onChange={(e) => onQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || (e.key !== "ArrowDown" && e.key !== "Enter")) return;
          e.preventDefault();
          const rows = list.current?.querySelectorAll<HTMLElement>("[data-nav-row]");
          if (e.key === "ArrowDown") rows?.[0]?.focus();
          else rows?.[0]?.click();
        }}
        className="h-full w-full min-w-0 bg-transparent text-ui text-fg-1 outline-none placeholder:text-panel-dim"
      />
      <IconButton icon="close" size="sm" label={t("common.close")} onClick={onClose} />
    </div>
  );
}

/**
 * The projects, in the place of the chats: a click takes one, a right click
 * opens its menu, dragging one (or Alt+arrows) moves it.
 */
export function ProjectList({ sections, waitingIds, query, chosen, scroller, onChoose, onNew, onAdd, onProjectMenu, onReorder }: {
  sections: AiChatRepoSection[];
  waitingIds: ReadonlySet<string>;
  query: string;
  chosen: string;
  scroller: RefObject<HTMLElement | null>;
  /** "" = all the projects. */
  onChoose: (scope: string) => void;
  onNew: (workspaceId: string) => void;
  onAdd: () => void;
  onProjectMenu: (event: MouseEvent, workspaceId: string) => void;
  /** The projects listed, in the order the user gave them. */
  onReorder?: (orderedIds: string[]) => void;
}) {
  const { t } = useTranslation();
  const { reorder, layer } = useReorder(scroller);
  // Read when a drag ends: the list may have changed meanwhile.
  const latest = useRef({ sections, onReorder });
  latest.current = { sections, onReorder };
  const place = useCallback((key: string, others: string[], index: number) => {
    const all = latest.current.sections.flatMap((section) => section.repos.flatMap((repo) => repo.id ?? []));
    const next = moveAmong(all, key, others, index);
    if (next.join() === all.join()) return false;
    latest.current.onReorder?.(next);
    return true;
  }, []);
  const q = query.trim().toLowerCase();
  const has = (repo: AiChatRepo) => repo.label.toLowerCase().includes(q);
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    if (sidebarListKey(event.currentTarget, event.target as HTMLElement, event.key)) event.preventDefault();
  };
  const row = (repo: AiChatRepo, order?: OrderItem) => (
    <ProjectRow
      key={repo.id ?? repo.label}
      repo={repo}
      chosen={repo.id === chosen}
      waitingIds={waitingIds}
      order={order}
      reorder={reorder}
      onChoose={onChoose}
      onNew={onNew}
      onMenu={repo.id && isFound(repo.id) ? undefined : onProjectMenu}
    />
  );
  const none = !sections.some((section) => section.repos.some((repo) => has(repo) || repo.worktrees?.some(has)));
  return (
    <div role="group" aria-label={t("shell.projects")} className="k-fade flex flex-col gap-0.5" onKeyDown={onKeyDown}>
      {layer}
      {!q && (
        <Item data-nav-row="all" aria-current={chosen === "" || undefined} onClick={() => onChoose("")}>
          <ItemTitle>{t("shell.allProjects")}</ItemTitle>
          {chosen === "" && <Icon name="check" size="inline" />}
        </Item>
      )}
      {sections.map((section) => {
        const repos = section.repos.filter((repo) => has(repo) || repo.worktrees?.some(has));
        if (repos.length === 0) return null;
        return (
          <div key={section.id ?? "ungrouped"} className="flex flex-col gap-0.5">
            {section.id !== null && <div className="mt-2 px-2 pb-1 text-[length:var(--k-text-row)] font-medium text-panel-dim">{section.name}</div>}
            {repos.flatMap((repo) => [
              // Among those a search found there is no order to give.
              row(repo, repo.id && onReorder && !q ? { label: repo.label, list: `projects:${section.id ?? ""}:${repo.pinned ? "pinned" : "rest"}`, key: repo.id, place } : undefined),
              ...(repo.worktrees ?? []).filter((worktree) => has(repo) || has(worktree)).map((worktree) => row(worktree)),
            ])}
          </div>
        );
      })}
      {q && none && <p className="px-2 py-2 text-ui text-panel-dim">{t("shell.noProjectFound")}</p>}
      {(!q || none) && (
        <Item tone="quiet" data-nav-row="add" onClick={onAdd}>
          <ItemTitle>{t("shell.addProject")}</ItemTitle>
        </Item>
      )}
    </div>
  );
}

function ProjectRow({ repo, chosen, waitingIds, order, reorder, onChoose, onNew, onMenu }: {
  repo: AiChatRepo;
  chosen: boolean;
  waitingIds: ReadonlySet<string>;
  /** Its place among the projects; a worktree has none. */
  order?: OrderItem;
  reorder: Reorder;
  onChoose: (scope: string) => void;
  onNew: (workspaceId: string) => void;
  onMenu?: (event: MouseEvent, workspaceId: string) => void;
}) {
  const { t } = useTranslation();
  const asks = chatsOf([repo]).filter(({ thread }) => chatState(thread, waitingIds) === "waiting").length;
  const id = repo.id;
  if (!id) return null;
  return (
    <div {...(order && orderAttributes(order))} onContextMenu={(e) => onMenu ? onMenu(e, id) : openMenu(e, repo.label, [
        { id: "open", label: t("menu.open"), icon: <Icon name={repo.worktree ? "branch" : "project"} size="inline" />, onSelect: () => onChoose(id) },
        { id: "new", label: t("shell.newThread"), icon: <Icon name="newConversation" size="inline" />, onSelect: () => onNew(id) },
        ...(repo.path ? [{ id: "copy", label: t("menu.copyPath"), icon: <Icon name="copy" size="inline" />, onSelect: () => void copyText(repo.path!) }] : []),
      ])} className={kx(itemVariants(), order && reorder.held === order.key && "opacity-50")}>
      <PlainButton
        data-nav-row="project"
        aria-current={chosen || undefined}
        aria-keyshortcuts={order ? "Alt+ArrowUp Alt+ArrowDown" : undefined}
        onPointerDown={order ? (e) => reorder.onPointerDown(e, order) : undefined}
        onKeyDown={order ? (e) => reorder.onKeyDown(e, order) : undefined}
        onClick={() => onChoose(id)}
        title={repo.originalLabel ?? repo.path}
        className={kx("flex h-full min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-[10px] text-left", repo.worktree ? "pl-5" : "pl-2")}
      >
        {repo.worktree && <RepoMark repo={repo} />}
        <span className="truncate">{repo.label}</span>
        {repo.pinned && <Icon name="pin" size="inline" className="shrink-0 text-panel-dim" />}
      </PlainButton>
      <span data-project-end className="flex h-full shrink-0 items-center gap-2 pr-2 pl-2 text-[length:var(--k-text-row)] text-panel-dim group-focus-within:hidden group-hover:hidden">
        {asks > 0 && t("shell.questions", { count: asks })}
        {chosen && <Icon name="check" size="inline" className="text-fg-1" />}
      </span>
      <span className="hidden shrink-0 items-center pr-1 group-focus-within:flex group-hover:flex">
        <IconButton icon="newConversation" size="sm" label={t("shell.newInProject", { project: repo.label })} onClick={() => onNew(id)} />
        {onMenu && <IconButton icon="more" size="sm" label={t("shell.projectMenu", { project: repo.label })} onClick={(e) => onMenu(e, id)} />}
      </span>
    </div>
  );
}
