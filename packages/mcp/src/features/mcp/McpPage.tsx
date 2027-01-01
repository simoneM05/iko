/**
 * The MCP page of the left panel, also what `/mcp` opens: the servers of one
 * engine as tiles, lit when on, and the services that can be connected from
 * here. The engine and the search, which also adds, are in its head.
 *
 * What is on is what the config file says; what works is what a check or a
 * session said (blocks.ts). An engine without MCP says so instead of showing
 * an empty page.
 */
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import ChevronDown from "@thock/ui/icons/chevron-down";
import Globe from "@thock/ui/icons/globe";
import Terminal from "@thock/ui/icons/terminal";
import { CenteredSpinner } from "@thock/ui/components/base/empty-state";
import { PILL, PILL_PRIMARY, SearchField } from "@thock/ui/components/application/settings/page-kit";
import { LocalOnlyNotice } from "@thock/ui/components/application/settings/local-only-notice";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@thock/ui/shadcn/dropdown-menu";
import { PanelPage } from "@thock/ui/kit/panel-page";
import { cn } from "@thock/ui/shadcn/utils";
import { ipc } from "@thock/ipc";
import { orderByStoredKeys, useCliNavOrder } from "@thock/ipc/cli-nav-order";
import { isWeb } from "@thock/ipc/transport";
import { usePanelPage } from "@thock/workbench/panel-page";
import { sessionKey, useWorkbenchSession, workbenchSession } from "@thock/workbench/session";
import { mcpApi } from "./api";
import { parseServerLine, serverBlocks, serverName } from "./blocks";
import { EngineBar } from "./EngineBar";
import { configErrorText, engineLabel } from "./labels";
import { McpConfigFormDialog, type McpConfigFormMode } from "./McpConfigFormDialog";
import { useAutoProbe, useMcpProbeStore } from "./probe-store";
import { ServiceCard } from "./ServiceCard";
import { CatalogTile, lineOf, ServiceTile, type BlockActions } from "./ServiceTile";
import { CONNECTABLE, SERVICES, serviceOf, type ServiceId } from "./services";
import { useSignInStore } from "./sign-in-store";
import type { McpConfigEntry, McpEngineId, McpEngineInventory, McpServerInput, McpSourceInfo } from "./types";
import { useMcpInventory } from "./useMcpInventory";

const GRID = "grid grid-cols-[repeat(auto-fill,minmax(min(220px,100%),1fr))] gap-2.5";
const RUNNERS = /^(npx|bunx|pnpx|uvx|uv|node|python3?|deno|docker)$/;

/** The search field also adds: an address, or a command that starts a program. */
function serverIn(line: string) {
  const target = parseServerLine(line);
  if (!target || "url" in target) return target;
  const program = target.command.split(/[\\/]/).pop() ?? "";
  return (RUNNERS.test(program) && target.args.length > 0) || /^(\/|[a-z]:\\)/i.test(target.command) ? target : null;
}

const inputFor = (name: string, target: NonNullable<ReturnType<typeof serverIn>>): McpServerInput => ({
  name,
  transport: "url" in target ? "http" : "stdio",
  command: "url" in target ? "" : target.command,
  args: "url" in target ? [] : target.args,
  cwd: "",
  env: [],
  url: "url" in target ? target.url : "",
  headers: [],
  enabled: true,
});

/** Engines switched off in Settings stay out; a failed read hides none. */
function useShownEngines(all: McpEngineInventory[] | undefined): McpEngineInventory[] {
  const [disabled, setDisabled] = useState<ReadonlySet<string>>(new Set());
  const order = useCliNavOrder();
  useEffect(() => {
    if (isWeb) return;
    let live = true;
    Promise.resolve()
      .then(() => ipc.listEngines())
      .then((engines) => {
        if (live && Array.isArray(engines)) setDisabled(new Set(engines.filter((engine) => !engine.enabled).map((engine) => engine.id)));
      })
      .catch(() => undefined);
    return () => { live = false; };
  }, []);
  return useMemo(
    () => orderByStoredKeys((all ?? []).map((engine) => ({ key: `cli:${engine.id}`, engine })), order)
      .map((item) => item.engine)
      .filter((engine) => !disabled.has(engine.id)),
    [all, disabled, order],
  );
}

/** Opens a chat with this engine and the text ready to send. */
function askInChat(engine: McpEngineId, text: string) {
  const { active, workspaces, startNewChat } = workbenchSession();
  const workspace = active?.workspacePath ?? workspaces[0]?.path;
  if (!workspace) return;
  startNewChat(workspace, engine);
  const after = workbenchSession();
  if (after.active?.engine === engine && after.active.sessionId === null) {
    const key = sessionKey(engine, null, after.active.workspacePath);
    const written = after.drafts[key]?.trim();
    // An unused chat comes back with what was being written in it.
    after.setDraft(key, written ? `${written}\n${text}` : text);
  }
  window.location.hash = "#/";
}

/** Where a new server can be written; the user's own config first. */
const targetsOf = (engine: McpEngineInventory | null): McpSourceInfo[] =>
  (engine?.sources ?? [])
    .filter((source) => source.creatable === true && source.crudForm)
    .sort((a, b) => Number(!a.source.endsWith("_user")) - Number(!b.source.endsWith("_user")));

function AddStrip({ line, target, engine, targets, busy, onAdd, onForm }: {
  line: string;
  target: NonNullable<ReturnType<typeof serverIn>>;
  engine: McpEngineInventory;
  targets: McpSourceInfo[];
  busy: boolean;
  onAdd: () => void;
  onForm: (source: McpSourceInfo) => void;
}) {
  const { t } = useTranslation();
  const Icon = "url" in target ? Globe : Terminal;
  const reason = engine.sources.find((source) => source.crudReasonCode)?.crudReasonCode;
  return (
    <div className="mb-6 flex items-center gap-3.5 rounded-[18px] bg-muted px-4 py-3.5 dark:bg-[oklch(0.185_0_0)]">
      <Icon className="size-4 shrink-0" aria-hidden />
      <span className="min-w-0 flex-1 text-ui wrap-anywhere">
        {line}
        {targets.length === 0 ? (
          <span className="mt-0.5 block text-small text-muted-foreground">
            {t("mcp.page.cannotAdd", { engine: engineLabel(engine.id) })} {reason ? t(`mcp.crudReason.${reason}`, { defaultValue: "" }) : null}
          </span>
        ) : null}
      </span>
      {targets.length > 0 ? (
        <>
          <DropdownMenu>
            <DropdownMenuTrigger className={cn(PILL, "gap-1")}>
              {t("mcp.page.options")}
              <ChevronDown className="size-3.5" aria-hidden />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {targets.map((source) => (
                <DropdownMenuItem key={source.source} onSelect={() => onForm(source)}>{t(`mcp.source.${source.source}`)}</DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
          <button type="button" disabled={busy} className={cn(PILL, PILL_PRIMARY)} onClick={onAdd}>{t("mcp.page.add")}</button>
        </>
      ) : null}
    </div>
  );
}

/** What the page says about the engine as a whole. */
function EngineNotes({ engine }: { engine: McpEngineInventory }) {
  const { t } = useTranslation();
  const name = engineLabel(engine.id);
  const notes = [
    engine.support !== "native" ? t(`mcp.support.${engine.support}`, { name }) : null,
    engine.support !== "none" && !engine.available ? t("mcp.notInstalled") : null,
  ].filter(Boolean);
  if (notes.length === 0 && engine.config.errors.length === 0) return null;
  return (
    <div className="mb-6 flex flex-col gap-1.5 text-ui text-muted-foreground">
      {notes.map((note) => <p key={note}>{note}</p>)}
      {engine.config.errors.map((error) => (
        <p key={`${error.source}:${error.path}`} role="alert" className="text-foreground wrap-anywhere">
          {error.message} <span className="text-small text-muted-foreground">{error.path}</span>
        </p>
      ))}
    </div>
  );
}

function EmptyPage({ engine }: { engine: McpEngineInventory }) {
  const { t } = useTranslation();
  if (engine.support === "none") return null;
  return (
    <div className="text-ui text-muted-foreground">
      <p>{t("mcp.page.empty", { engine: engineLabel(engine.id) })}</p>
      {engine.sources.length > 0 ? (
        <p className="mt-1.5 text-small wrap-anywhere">
          {t("mcp.sources.title")}: {engine.sources.map((info) => `${info.path}${info.exists ? "" : ` ${t("mcp.sources.missing")}`}`).join(", ")}
        </p>
      ) : null}
    </div>
  );
}

type Problem = { id: string | null; text: string };

export function McpPage({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const workspace = useWorkbenchSession((state) => state.active?.workspacePath ?? null);
  const hasProject = useWorkbenchSession((state) => state.active !== null || state.workspaces.length > 0);
  const store = useMcpInventory(workspace);
  // The list on screen may still be the one of the project before.
  const canManage = store.inventoryWorkspace === workspace;
  const [engineId, setEngineId] = useState<string>(() => usePanelPage.getState().engine ?? workbenchSession().active?.engine ?? "claude");
  const [query, setQuery] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const [form, setForm] = useState<McpConfigFormMode | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [connecting, setConnecting] = useState<ServiceId | null>(null);
  const results = useMcpProbeStore((state) => state.results);
  const checking = useMcpProbeStore((state) => state.pending);
  const probeError = useMcpProbeStore((state) => state.error);
  const signIns = useSignInStore();

  const selectEngine = (id: string) => {
    setEngineId(id);
    setQuery("");
    setOpenId(null);
    setProblem(null);
  };
  // Asked for while the page is open; taken once, so that opening the page by
  // hand later starts from the conversation again.
  const requested = usePanelPage((state) => state.engine);
  useEffect(() => {
    if (!requested) return;
    selectEngine(requested);
    usePanelPage.setState({ engine: null });
  }, [requested]);

  const engines = useShownEngines(store.inventory?.engines);
  const engine = engines.find((item) => item.id === engineId) ?? engines[0] ?? null;
  useAutoProbe(engine?.config.entries, workspace, !isWeb);

  const { waiting, done } = signIns;
  const blocks = useMemo(
    () => (engine && engine.support !== "none" ? serverBlocks(engine, results, checking, { waiting, done }) : []),
    [engine, results, checking, waiting, done],
  );
  const targets = targetsOf(engine);
  const target = serverIn(query);
  const needle = target ? "" : query.trim().toLowerCase();
  const matches = (text: string) => !needle || text.toLowerCase().includes(needle);
  const mine = engine ? blocks.filter((block) => matches(`${block.name} ${lineOf(t, block, engine.id)}`)) : [];
  // Only Claude Code has a sign-in this app can start.
  const canConnect = engine?.id === "claude" && engine.available && targets.some((source) => source.source === "claude_user");
  const taken = new Set(blocks.map((block) => serviceOf(block.name, block.entry)));
  const catalog = canConnect
    ? CONNECTABLE.filter((id) => !taken.has(id) && matches(`${SERVICES[id].name} ${t(`mcp.services.${id}.line`)}`))
    : [];

  const run = async (id: string | null, work: () => Promise<unknown>): Promise<boolean> => {
    setProblem(null);
    try {
      await work();
      return true;
    } catch (error) {
      setProblem({ id, text: configErrorText(t, error) });
      // Someone else wrote the file: show what it says now.
      if ((error as { code?: unknown } | null)?.code === "conflict") void store.reload();
      return false;
    }
  };

  /** Once in, the server is checked again and the page reads what the open chats say of it. */
  const signIn = async (entry: McpConfigEntry) => {
    setProblem(null);
    const outcome = await signIns.signIn(entry, workspace);
    if (outcome === "connected") {
      await useMcpProbeStore.getState().probe(entry, workspace);
      await store.reload();
    }
    return outcome;
  };

  const actions: BlockActions = {
    toggle: ({ entry }, enabled) => { if (entry) void run(entry.id, () => store.setEnabled(entry, enabled)); },
    signIn: ({ entry }) => { if (entry) void signIn(entry); },
    cancelSignIn: ({ entry }) => { if (entry) void signIns.cancel(entry, workspace); },
    signOut: ({ entry }) => {
      if (!entry) return;
      void run(entry.id, async () => {
        try {
          if (await signIns.signOut(entry, workspace)) await store.reload();
        } catch (error) {
          throw new Error(`${t("mcp.page.signOutFailed")} ${error instanceof Error ? error.message : String(error)}`.trim());
        }
      });
    },
    signInLink: ({ entry }) => (entry ? mcpApi.loginLink(entry, workspace) : Promise.resolve(null)),
    returnAddress: ({ entry }, address) => (entry ? mcpApi.loginAnswer(entry, workspace, address) : Promise.resolve()),
    // Asks first for a server that came with the project (probe-confirm.ts).
    check: ({ entry }) => { if (entry) void useMcpProbeStore.getState().probe(entry, workspace); },
  };

  const add = async () => {
    const [source] = targets;
    if (!target || !source || !engine) return;
    const name = serverName(target, engine.config.entries.map((entry) => entry.name));
    if (await run(null, () => store.createEntry(source.source, inputFor(name, target), workspace))) setQuery("");
  };

  const connect = async (service: ServiceId) => {
    const { url } = SERVICES[service];
    if (!engine || !url) return;
    setConnecting(service);
    const name = serverName({ command: service, args: [] }, engine.config.entries.map((entry) => entry.name));
    let created: McpConfigEntry | null = null;
    await run(null, async () => { created = await store.createEntry("claude_user", inputFor(name, { url }), workspace); });
    setConnecting(null);
    const entry = created as McpConfigEntry | null;
    if (!entry) return;
    const outcome = await signIn(entry);
    // Given up before it was ever connected: it goes back among the others.
    if (outcome === "cancelled" && entry.deletable) await run(null, () => store.deleteEntry(entry, workspace));
  };

  const remove = (entry: McpConfigEntry) =>
    run(entry.id, async () => {
      await store.deleteEntry(entry, workspace);
      signIns.forget(entry.id);
    });

  // Desktop only: the web bridge does not dispatch these commands.
  if (isWeb) {
    return <PanelPage title={t("settings.mcp")} onClose={onClose}><LocalOnlyNotice message={t("mcp.desktopOnly")} /></PanelPage>;
  }

  const open = openId?.startsWith("catalog:") ? null : blocks.find((block) => block.id === openId) ?? null;
  const openService = openId?.startsWith("catalog:") ? (openId.slice("catalog:".length) as ServiceId) : null;
  const signInError = open ? signIns.errors[open.id] : undefined;
  const cardError = open === null ? null
    : problem?.id === open.id ? problem.text
    : signInError !== undefined ? `${t("mcp.page.signInFailed")} ${signInError}`.trim()
    : null;
  // A sign-in that failed says so also with every tile closed.
  const failedSignIn = blocks.find((block) => signIns.errors[block.id] !== undefined);
  const pageError = openId ? null
    : problem?.text ?? (store.error ? configErrorText(t, store.error) : null) ?? probeError
    ?? (failedSignIn ? `${failedSignIn.name}: ${t("mcp.page.signInFailed")} ${signIns.errors[failedSignIn.id]}`.trim() : null);

  return (
    <PanelPage
      title={<>{t("settings.mcp")}{engine ? <span className="ml-2 text-[15px] font-normal tracking-normal text-panel-dim">{blocks.length}</span> : null}</>}
      // Every name is laid out, so the head keeps its place whichever is chosen.
      lead={(
        <span className="grid text-[15px] text-panel-dim">
          {engines.map((item) => (
            <span key={item.id} aria-hidden={item.id !== engine?.id} className={cn("col-start-1 row-start-1", item.id !== engine?.id && "invisible")}>{engineLabel(item.id)}</span>
          ))}
        </span>
      )}
      actions={(
        <div className="flex min-w-0 flex-wrap items-center justify-end gap-2.5">
          <EngineBar engines={engines} active={engine?.id ?? null} onSelect={selectEngine} />
          <SearchField
            value={query}
            onChange={setQuery}
            label={t("mcp.page.searchLabel")}
            placeholder={t("mcp.page.search")}
            onEnter={() => { if (canManage && store.pendingId === null) void add(); }}
            className="h-9 w-[260px] min-w-0 flex-[0_1_auto] max-sm:flex-[0_1_auto]"
          />
        </div>
      )}
      onClose={onClose}
    >
      <div className="-mx-3 mt-4 min-h-0 flex-1 overflow-y-auto px-3 pt-1 pb-14">
        {pageError ? (
          <div role="alert" className="mb-6 flex items-center gap-3 text-ui">
            <span className="min-w-0 flex-1 wrap-anywhere">{pageError}</span>
            {store.error ? <button type="button" className={PILL} onClick={() => void store.reload()}>{t("mcp.page.retry")}</button> : null}
          </div>
        ) : null}
        {store.loading && !store.inventory ? <CenteredSpinner className="py-10" /> : null}

        {engine ? (
          <div>
            {target ? (
              <AddStrip
                line={query.trim()}
                target={target}
                engine={engine}
                targets={canManage ? targets : []}
                busy={store.pendingId !== null}
                onAdd={() => void add()}
                onForm={(source) => setForm({
                  kind: "create",
                  source: source.source,
                  path: source.path,
                  options: source.crudForm!,
                  workspace,
                  initial: inputFor(serverName(target, engine.config.entries.map((entry) => entry.name)), target),
                })}
              />
            ) : null}
            <EngineNotes engine={engine} />
            {mine.length > 0 ? (
              <>
                <h2 className="mb-3 text-ui font-semibold">{t("mcp.page.mine")}</h2>
                <ul className={GRID}>
                  {mine.map((block) => (
                    <ServiceTile
                      key={block.id}
                      block={block}
                      engine={engine.id}
                      pending={!canManage || store.pendingId === block.id}
                      actions={actions}
                      onOpen={() => setOpenId(block.id)}
                    />
                  ))}
                </ul>
              </>
            ) : blocks.length === 0 && !needle ? <EmptyPage engine={engine} /> : null}
            {catalog.length > 0 ? (
              <>
                <h2 className="mt-8 mb-3 text-ui font-semibold first:mt-0">{t("mcp.page.toConnect")}</h2>
                <ul className={GRID}>
                  {catalog.map((id) => (
                    <CatalogTile key={id} service={id} busy={!canManage || connecting !== null} onConnect={() => void connect(id)} onOpen={() => setOpenId(`catalog:${id}`)} />
                  ))}
                </ul>
              </>
            ) : null}
            {needle && mine.length === 0 && catalog.length === 0 ? <p className="text-ui text-muted-foreground">{t("mcp.page.noMatch")}</p> : null}
            {engine.id !== "claude" && engine.support !== "none" && !needle && !target ? (
              <p className="mt-7 text-ui text-muted-foreground">{t("mcp.page.onlyClaude")}</p>
            ) : null}
          </div>
        ) : null}
      </div>

      {engine && (open || openService) ? (
        <ServiceCard
          key={openId}
          tileId={openId!}
          engine={engine.id}
          block={open}
          service={openService}
          pending={!canManage || (open !== null && store.pendingId === open.id)}
          error={cardError}
          justSignedIn={open !== null && signIns.latest === open.id}
          actions={actions}
          onConnect={(service) => void connect(service)}
          onAccess={(entry, level) => void run(entry.id, () => store.setAccess(entry, level))}
          onLaunchMode={(entry, mode) => void run(entry.id, () => store.setLaunchMode(entry, mode))}
          onEdit={canManage ? (entry) => {
            const options = engine.sources.find((source) => source.source === entry.source)?.crudForm;
            if (!options) return;
            setOpenId(null);
            setForm({ kind: "edit", entry, options, workspace });
          } : null}
          onRemove={canManage ? remove : null}
          onAsk={hasProject ? (text) => { askInChat(engine.id, text); onClose(); } : null}
          onClosed={() => { setOpenId(null); setProblem(null); }}
        />
      ) : null}
      {form ? (
        <McpConfigFormDialog
          mode={form}
          onSubmit={async (input) => {
            if (form.kind === "create") {
              await store.createEntry(form.source, input, form.workspace);
              setQuery("");
            } else await store.updateEntry(form.entry, input, form.workspace);
          }}
          onClose={(refresh) => {
            setForm(null);
            if (refresh) void store.reload();
          }}
        />
      ) : null}
    </PanelPage>
  );
}
