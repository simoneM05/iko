import { useEffect, useMemo, useState, type MouseEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { Artifact } from "@thock/ipc";
import { relativeTime } from "@thock/i18n/relative-time";
import { ArtifactFrame } from "@thock/chat/features/chat/artifact-panel/ArtifactFrame";
import { pageEntries, versionEntries } from "@thock/chat/features/chat/artifact-panel/PageBar";
import { ScriptsOff } from "@thock/chat/features/chat/artifact-panel/PageBlock";
import { PageThumb } from "@thock/chat/features/chat/artifact-panel/PageThumb";
import { publishedInChat } from "@thock/chat/features/chat/artifact-panel/published-in-chat";
import { useArtifacts } from "@thock/chat/features/chat/artifact-panel/store";
import { useChatStore } from "@thock/chat/features/chat/store";
import { ContextMenu } from "@thock/ui/components/context-menu";
import { GlassPanel, PanelTools, type GlassPanelContent } from "@thock/ui/kit/glass-panel";
import { Icon, IconButton } from "@thock/ui/kit/primitives";
import { openExternal } from "@thock/ipc/platform";
import { openLink } from "@thock/workbench/features/site/open-link";
import { CLAUDE_GALLERY, usePublished, type Published } from "@thock/workbench/features/site/published";
import { useSites } from "@thock/workbench/features/site/store";
import { focusWorkbenchComposer } from "@thock/workbench/session";

const ROW = "flex w-full min-w-0 cursor-pointer items-center gap-3 rounded-[10px] p-1.5 text-left outline-none hover:bg-(--k-glass-hover) focus-visible:ring-2 focus-visible:ring-ring/60";

/** The Artifacts panel: every page made in the chats, always one click away.
 *  One opens here and stays while the chats change, following the file; those
 *  on claude.ai open in the Browser panel. */
export function ArtifactsPanel({ workspacePath, chat, visible }: GlassPanelContent) {
  const [path, setPath] = useState<string | null>(null);
  const page = useArtifacts((s) => (path === null ? undefined : s.items[path]));
  usePublishedOf(chat, visible);
  useEffect(() => {
    if (visible) void useArtifacts.getState().load();
  }, [visible]);
  // It may have changed since it was last on screen.
  const shown = page?.path;
  useEffect(() => {
    if (visible && shown) void useArtifacts.getState().refresh(shown);
  }, [visible, shown]);
  return (
    <GlassPanel main width={560} className="h-[min(760px,100%)]">
      {page ? <PageOpen page={page} visible={visible} onBack={() => setPath(null)} /> : <PageList workspacePath={workspacePath} onOpen={setPath} />}
    </GlassPanel>
  );
}

/** What the chat on screen published goes in the list, looked for only when a
 *  message is added or the answer ends. */
function usePublishedOf(chat: string | undefined, visible: boolean) {
  const at = useChatStore((s) => {
    const session = chat === undefined || !visible ? undefined : s.bySession[chat];
    return session ? `${session.messages.length} ${session.streaming}` : null;
  });
  useEffect(() => {
    if (at === null || chat === undefined) return;
    usePublished.getState().remember(publishedInChat(useChatStore.getState().bySession[chat]?.messages ?? []));
  }, [at, chat]);
}

function PageOpen({ page, visible, onBack }: { page: Artifact; visible: boolean; onBack: () => void }) {
  const { t } = useTranslation();
  const reloadKey = useArtifacts((s) => s.reloads[page.path] ?? 0);
  const scripts = useArtifacts((s) => page.made || s.running[page.path] === true);
  const working = useChatStore((s) => page.session !== null && s.streamingByKey[page.session] === true);
  const [menu, setMenu] = useState<{ kind: "versions" | "more"; x: number; y: number } | null>(null);
  // Loaded at the first look, then kept while the panel is hidden.
  const [seen, setSeen] = useState(visible);
  if (visible && !seen) setSeen(true);
  const openMenu = (event: MouseEvent<HTMLElement>, kind: "versions" | "more") => {
    const box = event.currentTarget.getBoundingClientRect();
    setMenu({ kind, x: box.left, y: box.bottom + 4 });
  };
  return (
    <>
      <header data-panel-grab className="flex h-12 shrink-0 items-center gap-1 pr-2 pl-2">
        <IconButton icon="back" label={t("views.artifacts.all")} onClick={onBack} />
        <h2 title={page.path} className="min-w-0 flex-1 truncate px-1 text-[15px] font-semibold">{page.title}</h2>
        {page.versions.length > 1 && (
          <button
            type="button"
            aria-haspopup="menu"
            disabled={working}
            title={t(working ? "views.artifacts.versionsBusy" : "views.artifacts.versions")}
            onClick={(event) => openMenu(event, "versions")}
            className="flex h-8 shrink-0 items-center gap-1 rounded-[10px] px-2 text-muted-foreground outline-none enabled:cursor-pointer enabled:hover:bg-(--k-glass-hover) enabled:hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60 disabled:opacity-50"
          >
            {t("views.artifacts.version", { n: page.current ?? page.versions.at(-1)!.n })}
            <Icon name="collapse" size="inline" />
          </button>
        )}
        <IconButton
          icon="edit"
          label={t("views.artifacts.askChange")}
          disabled={page.missing}
          onClick={() => {
            useChatStore.getState().requestMention(page.path);
            focusWorkbenchComposer();
          }}
        />
        <IconButton icon="more" label={t("views.artifacts.more")} aria-haspopup="menu" onClick={(event) => openMenu(event, "more")} />
        <PanelTools />
      </header>
      {page.missing ? (
        <p role="status" className="px-4 py-3 break-all text-muted-foreground">{t("views.artifacts.missing", { path: page.path })}</p>
      ) : (
        // Room around it: the page has its own corners.
        <div className="flex min-h-0 flex-1 flex-col px-2 pb-2">
          {seen && <ArtifactFrame key={page.path} path={page.path} title={page.title} reloadKey={reloadKey} scripts={scripts} />}
          {page.hasScripts && !scripts && <ScriptsOff path={page.path} />}
        </div>
      )}
      {menu && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          width={menu.kind === "versions" ? 320 : undefined}
          ariaLabel={t(`views.artifacts.${menu.kind}`)}
          onClose={() => setMenu(null)}
          entries={menu.kind === "versions" ? versionEntries(t, page, page.versions.map(({ n, at }) => ({ n, at, request: null }))) : pageEntries(t, page, working)}
        />
      )}
    </>
  );
}

function PageList({ workspacePath, onOpen }: { workspacePath: string; onOpen: (path: string) => void }) {
  const { t } = useTranslation();
  const items = useArtifacts((s) => s.items);
  const loaded = useArtifacts((s) => s.loaded);
  const online = usePublished((s) => s.list);
  const { here, elsewhere, published } = useMemo(() => {
    const all = Object.values(items).sort((a, b) => b.updatedAt - a.updatedAt);
    const ours = new Set(all.map((item) => item.publishedUrl));
    return {
      here: all.filter((item) => item.workspace === workspacePath),
      elsewhere: all.filter((item) => item.workspace !== workspacePath),
      published: online.filter((item) => !ours.has(item.url)),
    };
  }, [items, online, workspacePath]);
  const empty = loaded && here.length + elsewhere.length + published.length === 0;
  return (
    <>
      <header data-panel-grab className="flex h-12 shrink-0 items-center gap-1 pr-2 pl-4">
        <h2 className="min-w-0 flex-1 truncate text-[15px] font-semibold">{t("shell.pane.artifacts")}</h2>
        <PanelTools />
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto px-2.5 pb-2.5">
        {empty && <p className="px-1.5 py-1 text-muted-foreground">{t("views.artifacts.emptyBody")}</p>}
        <Group label={t("views.artifacts.thisProject")} count={here.length}>
          {here.map((item) => <PageRow key={item.path} item={item} onOpen={onOpen} />)}
        </Group>
        <Group label={t("views.artifacts.otherProjects")} count={elsewhere.length}>
          {elsewhere.map((item) => <PageRow key={item.path} item={item} project onOpen={onOpen} />)}
        </Group>
        <Group label={t("views.artifacts.onClaude")} count={published.length}>
          {published.map((item) => <PublishedRow key={item.url} item={item} />)}
        </Group>
        <button
          type="button"
          onClick={() => {
            if (!useSites.getState().open(CLAUDE_GALLERY)) openExternal(CLAUDE_GALLERY);
          }}
          className={`${ROW} mt-2 text-muted-foreground hover:text-foreground`}
        >
          <span className="grid w-[72px] shrink-0 place-items-center"><Icon name="toolWeb" /></span>
          <span className="truncate">{t("views.artifacts.gallery")}</span>
        </button>
      </div>
    </>
  );
}

function Group({ label, count, children }: { label: string; count: number; children: ReactNode }) {
  if (count === 0) return null;
  return (
    <section aria-label={label} className="mb-2">
      <h3 className="px-1.5 pt-1.5 pb-1 text-[13px] text-muted-foreground">{label}</h3>
      <ul role="list">{children}</ul>
    </section>
  );
}

function PageRow({ item, project, onOpen }: { item: Artifact; project?: boolean; onOpen: (path: string) => void }) {
  const { t } = useTranslation();
  const where = item.missing ? t("views.artifacts.missingShort") : project ? item.workspace?.split(/[\\/]/).pop() : item.name;
  return (
    <li>
      <button type="button" title={item.path} onClick={() => onOpen(item.path)} className={ROW}>
        {item.missing ? <Picture /> : <PageThumb key={item.current} path={item.path} width={72} height={44} className="rounded-[7px]" />}
        <Words title={item.title} under={where} at={item.updatedAt} />
      </button>
    </li>
  );
}

function PublishedRow({ item }: { item: Published }) {
  const { t } = useTranslation();
  const title = item.title || t("views.artifacts.untitled");
  return (
    <li className="group/row relative">
      <button type="button" title={item.url} onClick={() => openLink(item.url)} className={`${ROW} pr-10`}>
        <Picture />
        <Words title={title} under="claude.ai" at={item.at} />
      </button>
      <span className="absolute top-1/2 right-1.5 -translate-y-1/2 opacity-0 group-focus-within/row:opacity-100 group-hover/row:opacity-100">
        <IconButton size="sm" icon="close" label={t("views.artifacts.forgetNamed", { name: title })} onClick={() => usePublished.getState().forget(item.url)} />
      </span>
    </li>
  );
}

const Picture = () => (
  <span aria-hidden className="grid h-11 w-[72px] shrink-0 place-items-center rounded-[7px] bg-(--k-glass-hover) text-muted-foreground">
    <Icon name="artifact" />
  </span>
);

const Words = ({ title, under, at }: { title: string; under?: string; at: number }) => (
  <span className="min-w-0 flex-1">
    <span className="block truncate font-medium">{title}</span>
    <span className="k-tnum block truncate text-[13px] text-muted-foreground">{[under, relativeTime(at)].filter(Boolean).join(" · ")}</span>
  </span>
);
