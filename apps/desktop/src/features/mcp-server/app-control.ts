import { isArtifactPage, useArtifacts } from "@thock/chat/features/chat/artifact-panel/store";
import { parseDraftSessionKey } from "@thock/chat/features/chat/store/persistence";
import { isSheet } from "@thock/files/features/files/blank-sheet";
import { useFilesStore } from "@thock/files/features/files/store";
import { ipc } from "@thock/ipc";
import { raise, settle, useAgentRequests, waitForAnswer, whenAllowedLater, type Switch, type Wanted } from "@thock/workbench/features/agent-requests";
import { consentOf, PAGE_ACTIONS, useConsentOf, useReaders, viewOfTab } from "@thock/workbench/features/site/readers";
import { activeTab, browsedProject, tabsOf, useSites } from "@thock/workbench/features/site/store";
import { isWebPage, webPagesOpenHere } from "@thock/workbench/features/site/web-page";
import { openPanelPage } from "@thock/workbench/panel-page";
import { sessionKey, workbenchSession } from "@thock/workbench/session";
import { readUiMode, type PaneId } from "../../shell/layout-state";
import { usePanelsStore } from "../../shell/pane/use-panels";
import { goToProject, notifyRequest, wakeChat } from "./agent-chats";

/**
 * What an agent asks of the window (thock-agents `app_control.rs`; the path of
 * a file is already checked by `app_link.rs`). It acts on the project on screen
 * only: an agent at work in another one must not move what the user looks at.
 * The answers go to the agent, so they are in English and not localized.
 */

/** No terminal: opening it starts a shell, and only the user does that. */
const PANELS: Record<string, PaneId> = { browser: "site", artifacts: "artifacts", files: "files", changes: "changes" };
const PANEL_NAMES = [...Object.keys(PANELS), "tasks"];

/** The tasks are a page of the panel on the left, the others open beside the chat. */
function showPanel(name: string, workspace: string): void {
  if (name === "tasks") openPanelPage("tasks");
  else if (name === "browser") showBrowser(workspace);
  else usePanelsStore.getState().show(PANELS[name]);
}

/** What is not text is nothing: a list of one address would read like it. */
const textOf = (value: unknown) => (typeof value === "string" ? value : "");

/** How long a call waits for the user. Some engines give a tool 60 seconds in
 *  all, and what follows in the page may take 17 (`site_act.rs`). */
export const ANSWER_WAIT_MS = 35_000;

/** Only the user can let this go on: a card asks them. */
class NeedsUser extends Error {
  constructor(message: string, readonly request: string, readonly kind: Wanted["kind"], /** For the agent, once allowed: "The user has now allowed you to …". */ readonly to: string) {
    super(message);
  }
}

/** The call as the agent makes it: it waits for the user a little, and a yes
 *  that comes later starts again the chat that asked. */
export async function answerAgent(args: Record<string, unknown>): Promise<string | PageToRead> {
  const until = Date.now() + ANSWER_WAIT_MS;
  const from = askingChat(String(args.workspace ?? ""));
  const allowed = new Set<Wanted["kind"]>();
  for (;;) {
    try {
      return controlApp(args, allowed);
    } catch (cause) {
      if (!(cause instanceof NeedsUser)) throw cause;
      const said = await waitForAnswer(cause.request, until - Date.now(), from);
      if (said === "denied") throw new Error(SAID_NO);
      if (said === "dropped") throw new Error("Nothing was done, and the question is gone: the user changed something in Kitsubi meanwhile. Tell them, and try again only if they want it.");
      if (said === "allowed") {
        allowed.add(cause.kind);
        continue;
      }
      if (from) whenAllowedLater(cause.request, from, () => wakeChat(from, `The user has now allowed you to ${cause.to}. Go on from there.`));
      throw new Error(`${cause.message} Kitsubi asks them over the message field of the chat. Tell them and end your turn: ${from ? "Kitsubi starts you again when they allow it." : "ask them to write to you after they answer."}`);
    }
  }
}

/** The call names only the project: with two of its chats at work, nobody
 *  knows which one asks. One without a session yet cannot be written to. */
function askingChat(workspace: string): string | null {
  const [key, another] = atWork(workspace);
  return key && !another && !parseDraftSessionKey(key) ? key : null;
}

/** Who is elsewhere hears of a question as of any other of an agent. */
useAgentRequests.subscribe(({ open }, before) => {
  for (const request of open) {
    if (request.wanted.kind === "show" || before.open.includes(request)) continue;
    const { active } = workbenchSession();
    const key = askingChat(request.project) ?? (active && sessionKey(active.engine, active.sessionId, active.workspacePath));
    if (key) notifyRequest(key, request);
  }
});

/** The same question shows in the Browser panel: whoever is answered first. */
useReaders.subscribe((state) => {
  for (const { id, project, wanted } of useAgentRequests.getState().open) {
    if (wanted.kind !== "site") continue;
    const reads = consentOf(state, project, wanted.site);
    const said = wanted.uses && reads !== "denied" ? useConsentOf(state, project, wanted.site) : reads;
    if (said !== "asked") settle(id, said ? said === "allowed" : null);
  }
});

const SAID_NO = "The user said no: nothing was done. Do not ask again or go around it.";

function needs(project: string, wanted: Wanted, yes: () => unknown, message: string, to: string, more?: { no: () => unknown; always: () => unknown }): never {
  const request = raise(project, wanted, { yes, ...more });
  if (!request) throw new Error(SAID_NO);
  throw new NeedsUser(message, request, wanted.kind, to);
}

/** `allowed`: what the user said yes to during this call. */
export function controlApp(args: Record<string, unknown>, allowed: ReadonlySet<Wanted["kind"]> = new Set()): string | PageToRead {
  if (readUiMode() === "classic" && args.tool === "ask_file") {
    throw new Error("That file is outside the projects open in Kitsubi, and its classic interface cannot ask the user to allow it. Put a copy in the project, or tell the user.");
  }
  if (readUiMode() === "classic") throw new Error("Kitsubi's classic interface has no panels to show this in.");
  const workspace = String(args.workspace ?? "");
  const onScreen = workbenchSession().active?.workspacePath === workspace;
  if (args.off && !allowed.has("switch")) switchOn(workspace, args.off === "both" || args.off === "use" ? args.off : "read");
  switch (args.tool) {
    case "ask_file":
      return allowed.has("file") ? "allowed" : fileOutside(textOf(args.path), args.publish === true, workspace);
    case "open_page":
      return openPage(textOf(args.url), workspace);
    case "status":
      return status(workspace, onScreen);
    case "read_page":
    case "page_image":
      return pageToRead(workspace);
    case "use_page":
      return pageToUse(workspace, args.action);
  }
  switch (args.tool) {
    case "reload_page": {
      const sites = useSites.getState();
      const tab = activeTab(tabsOf(sites, workspace));
      if (!tab?.url) throw new Error("No page is open in the Browser panel.");
      if (asksFromBehind(workspace)) {
        // What the user is reading, or a form half filled in.
        if (sites.shown === workspace) {
          throw new Error("The user is looking at that page while another conversation works, so it was not reloaded. Tell them to reload it.");
        }
        sites.reload(tab.id, workspace);
        return `Reloading ${withoutQuery(tab.url)}. It is not on screen.`;
      }
      sites.reload(tab.id, workspace);
      showBrowser(workspace);
      return `Reloading ${withoutQuery(tab.url)}.`;
    }
    case "open_file": {
      const path = textOf(args.path);
      if (!onScreen) return offer(workspace, { kind: "show", what: "file", name: path }, () => openFile(path, args.line, workspace));
      return openFile(path, args.line, workspace);
    }
    case "show_panel": {
      const panel = String(args.panel);
      if (!PANEL_NAMES.includes(panel)) throw new Error(`panel must be one of: ${PANEL_NAMES.join(", ")}`);
      if (!onScreen) {
        return offer(workspace, { kind: "show", what: "panel", name: panel }, () => showPanel(panel, workspace));
      }
      if (panel !== "browser" || !asksFromBehind(workspace)) showPanel(panel, workspace);
      else if (!panelIsOpen("site") || browsedProject(useSites.getState(), workspace) !== workspace) {
        throw new Error("The user may be looking at another conversation, so the browser panel was not opened. Tell them to open it.");
      }
      return `The ${panel} panel is open.`;
    }
    default:
      throw new Error(`unknown tool: ${String(args.tool)}`);
  }
}

function switchOn(workspace: string, off: Switch | "both"): never {
  // Only what the question names.
  const yes = async () => {
    if (off !== "use") await ipc.setAppReadPages(true);
    if (off !== "read") await ipc.setAppUsePages(true);
  };
  const [turnedOff, to] = { read: ["reading pages", "read pages"], use: ["using pages", "use pages"], both: ["reading and using pages", "read and use pages"] }[off];
  needs(workspace, { kind: "switch", off }, yes, `Nothing was done: the user has turned ${turnedOff} off and has to turn it on first.`, to);
}

function fileOutside(path: string, publish: boolean, workspace: string): never {
  needs(
    workspace,
    { kind: "file", path, publish },
    () => ipc.allowAgentFile(path, publish),
    `Nothing was done: ${path} is outside the projects and folders open in Kitsubi, so the user has to allow this file first.`,
    `${publish ? "publish" : "open"} ${path}`,
  );
}

/** Nothing moves by itself while the user is in another project: a card offers
 *  to go there. The agent has nothing to wait for. */
function offer(workspace: string, wanted: Wanted, show: () => unknown): string {
  const from = askingChat(workspace);
  const yes = async () => {
    await goToProject(workspace, from);
    await show();
  };
  if (!raise(workspace, wanted, { yes })) throw new Error("The user is looking at another project and chose not to see this now. Do not offer it again.");
  return "The user is looking at another project, so nothing on screen changed: Kitsubi offers to take them there. Nothing else to do.";
}

/** The panel, on the pages of this project: it may be on those of another. */
function showBrowser(workspace: string) {
  useSites.getState().browse(workspace);
  usePanelsStore.getState().show("site");
}

const panelIsOpen = (id: PaneId) => usePanelsStore.getState().open.includes(id);

/** The conversations at work that may be of this project, with a tab or not: a
 *  click in the sidebar replaces the tab of one that goes on. One that nobody
 *  knows yet counts too. */
function atWork(workspace: string): string[] {
  const { openTabs, sessions, streamingByKey } = workbenchSession();
  const known = [...openTabs, ...sessions];
  return Object.keys(streamingByKey).filter((key) => {
    const conversation = known.find((each) => sessionKey(each.engine, each.sessionId, each.workspacePath) === key) ?? parseDraftSessionKey(key);
    return !conversation || conversation.workspacePath === workspace;
  });
}

/** Whether the call may come from a conversation that is not the one on screen.
 *  It names only the project, so with another one at work there it counts as
 *  coming from behind: a page must not take the place of what is looked at. */
function asksFromBehind(workspace: string): boolean {
  const { active } = workbenchSession();
  if (active?.workspacePath !== workspace) return true;
  const onScreen = sessionKey(active.engine, active.sessionId, active.workspacePath);
  return atWork(workspace).some((key) => key !== onScreen);
}

function openPage(url: string, workspace: string): string {
  const { active, openTabs } = workbenchSession();
  if (active?.workspacePath !== workspace && !openTabs.some((tab) => tab.workspacePath === workspace) && atWork(workspace).length === 0) {
    throw new Error("No conversation of this project is open in Kitsubi: give the user the link instead.");
  }
  const sites = useSites.getState();
  if (!asksFromBehind(workspace)) {
    if (sites.open(url, workspace)) return `Opened ${url} in the Browser panel. The user sees it; its content is not returned here (read_page, where there is one, gives it).`;
  } else {
    const opened = sites.openBehind(url, workspace);
    if (opened && active?.workspacePath !== workspace) {
      raise(workspace, { kind: "show", what: "page", name: withoutQuery(url) }, {
        yes: async () => {
          await goToProject(workspace, askingChat(workspace));
          showBrowser(workspace);
        },
      });
    }
    if (opened === "shown") return `${url} is already on screen in the Browser panel. It was not loaded again: the user may be in the middle of something there.`;
    // Loaded when the user looks at it.
    if (opened) return "The user may be looking at something else, so nothing on screen changed: the page is ready in a tab of this project's Browser panel, marked as new. Tell them.";
  }
  throw new Error(
    webPagesOpenHere()
      ? "The Browser panel shows only https pages and http sites of this computer (http://localhost:<port>). For a file of the project use open_file."
      : "Here the Browser panel shows only http sites of this computer (http://localhost:<port>): give the user the link instead.",
  );
}

/** A page the user lets be read: app_link.rs reads it, if it is still there. */
export interface PageToRead {
  view: number;
  origin: string;
}

/** The page in front in the project's Browser, once the user allowed its site. */
function pageToRead(workspace: string): PageToRead {
  const { url, tab, origin } = webPageInFront(workspace, "read it");
  const said = useReaders.getState().ask(workspace, origin);
  if (said === "denied") throw new Error(`The user does not let agents read ${origin}. Do not ask again: they can change it in the header of the Browser panel.`);
  if (said === "asked") {
    showQuestion(url, workspace);
    const answer = (yes: boolean) => () => useReaders.getState().answer(workspace, origin, yes);
    needs(workspace, { kind: "site", site: origin, uses: false }, answer(true), `Nothing was read: the user has to allow ${origin} first.`, `read ${origin}`, {
      no: answer(false),
      always: () => useReaders.getState().keep(workspace, origin, "read"),
    });
  }
  return { view: loadedView(tab), origin };
}

/** The same to click and write in it: a yes of its own, and only in sight of
 *  the user, who can stop it (SitePanel.tsx). */
function pageToUse(workspace: string, wanted: unknown): PageToRead {
  const action = PAGE_ACTIONS.find((each) => each === wanted);
  if (!action) throw new Error(`action must be one of: ${PAGE_ACTIONS.join(", ")}`);
  const readers = useReaders.getState();
  if (readers.stopped[workspace]) {
    throw new Error('The user stopped you: nothing was done. Do not try again or go around it. Tell them where you were; they can press "Let it go on" in the Browser panel.');
  }
  const { url, tab, origin } = webPageInFront(workspace, "use it");
  const said = readers.askUse(workspace, origin);
  if (said === "denied") throw new Error(`The user does not let agents use ${origin}. Do not ask again: they can change it in the header of the Browser panel.`);
  if (said === "asked") {
    showQuestion(url, workspace);
    const answer = (yes: boolean) => () => useReaders.getState().answerUse(workspace, origin, yes);
    needs(workspace, { kind: "site", site: origin, uses: true }, answer(true), `Nothing was done: the user has to let agents use ${origin} first.`, `use ${origin}`, {
      no: answer(false),
      always: () => useReaders.getState().keep(workspace, origin, "use"),
    });
  }
  if (useSites.getState().shown !== workspace) {
    if (asksFromBehind(workspace)) throw new Error("Nothing was done: that page is not on screen, and the user may be looking at something else. Ask them to open the Browser panel on this project.");
    showBrowser(workspace);
    throw new Error("Nothing was done: that page was not on screen. It is now: try again.");
  }
  const view = loadedView(tab);
  readers.act(workspace, origin, action);
  return { view, origin };
}

function webPageInFront(workspace: string, instead: string) {
  const tab = activeTab(tabsOf(useSites.getState(), workspace));
  if (!tab?.url) throw new Error("No page is open in this project's Browser panel.");
  if (!isWebPage(tab.url)) throw new Error(`${withoutQuery(tab.url)} is served by this computer: ${instead} with your own tools.`);
  return { url: tab.url, tab: tab.id, origin: new URL(tab.url).origin };
}

function showQuestion(url: string, workspace: string) {
  const sites = useSites.getState();
  if (sites.shown === workspace) return;
  if (asksFromBehind(workspace)) sites.openBehind(url, workspace);
  else showBrowser(workspace);
}

function loadedView(tab: number): number {
  const view = viewOfTab(tab);
  if (view === null) throw new Error("That page is not loaded yet: it loads when the user opens the Browser panel. Tell them.");
  return view;
}

function openFile(path: string, line: unknown, workspace: string): string {
  const at = typeof line === "number" && line >= 1 ? { from: line, to: line } : undefined;
  const { active, streamingByKey } = workbenchSession();
  const key = active && sessionKey(active.engine, active.sessionId, active.workspacePath);
  // A page fills the conversation that asked for it, not another one the user
  // went to meanwhile.
  if (key && !at && isArtifactPage(path) && streamingByKey[key]) {
    void useArtifacts.getState().open(key, path, workspace);
    return `Opened ${path} as a page in the conversation.`;
  }
  void useFilesStore.getState().openFile(path, at);
  return `Opened ${path}${at ? ` at line ${at.from}` : ""} in Kitsubi's editor.`;
}

function status(workspace: string, onScreen: boolean): string {
  const { list, active } = tabsOf(useSites.getState(), workspace);
  const { activeFilePath } = useFilesStore.getState();
  const { open } = usePanelsStore.getState();
  return JSON.stringify({
    projectOnScreen: onScreen,
    pages: list.flatMap((tab) => (tab.url ? [{ address: withoutQuery(tab.url), front: tab.id === active }] : [])),
    ...(onScreen && {
      // A blank sheet is not a file an agent can read.
      fileOnScreen: activeFilePath && isSheet(activeFilePath) ? null : activeFilePath,
      openPanels: Object.keys(PANELS).filter((name) => open.includes(PANELS[name])),
    }),
  });
}

/** What follows the path may be a key of the user's: not for the agent. */
function withoutQuery(url: string): string {
  const { origin, pathname } = new URL(url);
  return origin + pathname;
}
