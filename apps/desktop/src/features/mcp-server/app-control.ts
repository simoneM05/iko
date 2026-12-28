import { isArtifactPage, useArtifacts } from "@thock/chat/features/chat/artifact-panel/store";
import { useFilesStore } from "@thock/files/features/files/store";
import { activeTab, tabsOf, useSites } from "@thock/workbench/features/site/store";
import { webPagesOpenHere } from "@thock/workbench/features/site/web-page";
import { sessionKey, workbenchSession, type WorkbenchSessionRef } from "@thock/workbench/session";
import { readUiMode, type PaneId } from "../../shell/layout-state";
import { usePanelsStore } from "../../shell/pane/use-panels";

/**
 * What an agent asks of the window (thock-agents `app_control.rs`; the path of
 * a file is already checked by `app_link.rs`). It acts on the project on screen
 * only: an agent at work in another one must not move what the user looks at.
 * The answers go to the agent, so they are in English and not localized.
 */

/** No terminal: opening it starts a shell, and only the user does that. */
const PANELS: Record<string, PaneId> = { browser: "site", artifacts: "artifacts", files: "files", changes: "changes", tasks: "tasks" };

export function controlApp(args: Record<string, unknown>): string {
  if (readUiMode() === "classic") throw new Error("Iko's classic interface has no panels to show this in.");
  const workspace = String(args.workspace ?? "");
  const onScreen = workbenchSession().active?.workspacePath === workspace;
  const chat = chatOf(workspace);
  switch (args.tool) {
    case "open_page":
      return openPage(String(args.url ?? ""), chat);
    case "status":
      return status(chat, onScreen);
  }
  if (!onScreen) throw new Error("The user is looking at another project in Iko, so nothing was changed. Tell them what to open.");
  switch (args.tool) {
    case "reload_page": {
      const tab = activeTab(tabsOf(useSites.getState(), chat ?? ""));
      if (!chat || !tab?.url) throw new Error("No page is open in the Browser panel.");
      useSites.getState().reload(tab.id, chat);
      if (isActive(chat)) usePanelsStore.getState().show("site");
      return `Reloading ${withoutQuery(tab.url)}.`;
    }
    case "open_file":
      return openFile(String(args.path ?? ""), args.line, workspace);
    case "show_panel": {
      const panel = String(args.panel);
      if (!Object.hasOwn(PANELS, panel)) throw new Error(`panel must be one of: ${Object.keys(PANELS).join(", ")}`);
      // The Browser belongs to the conversation that asks, not to the one on screen.
      if (panel === "browser" && chat && !isActive(chat)) {
        useSites.getState().setOpen(chat, true);
        return `The user is looking at another conversation: the browser panel opens when they come back to this one.`;
      }
      usePanelsStore.getState().show(PANELS[panel]);
      return `The ${panel} panel is open.`;
    }
    default:
      throw new Error(`unknown tool: ${String(args.tool)}`);
  }
}

const keyOf = (tab: WorkbenchSessionRef) => sessionKey(tab.engine, tab.sessionId, tab.workspacePath);
const isActive = (chat: string) => {
  const { active } = workbenchSession();
  return active !== null && keyOf(active) === chat;
};

/** The conversation that asks. The call names only the project: it is the one
 *  at work there, and the one on screen when that does not tell. */
function chatOf(workspace: string): string | null {
  const { active, openTabs, streamingByKey } = workbenchSession();
  const here = active?.workspacePath === workspace ? keyOf(active) : null;
  if (here && streamingByKey[here]) return here;
  const chats = openTabs.filter((tab) => tab.workspacePath === workspace).map(keyOf);
  const working = chats.filter((chat) => streamingByKey[chat]);
  return working.length === 1 ? working[0] : (here ?? working[0] ?? chats[0] ?? null);
}

function openPage(url: string, chat: string | null): string {
  if (!chat) throw new Error("No conversation of this project is open in Iko: give the user the link instead.");
  const sites = useSites.getState();
  if (isActive(chat)) {
    if (sites.open(url, chat)) return `Opened ${url} in the Browser panel. The user sees it; its content is not returned here.`;
  } else {
    // Loaded when the user goes there.
    const before = tabsOf(sites, chat).list.length;
    sites.openTab(url, chat, true);
    if (tabsOf(useSites.getState(), chat).list.length > before) {
      sites.setOpen(chat, true);
      return "The user is looking at another conversation: the page is ready in this one's Browser panel.";
    }
  }
  throw new Error(
    webPagesOpenHere()
      ? "The Browser panel shows only https pages and http sites of this computer (http://localhost:<port>). For a file of the project use open_file."
      : "Here the Browser panel shows only http sites of this computer (http://localhost:<port>): give the user the link instead.",
  );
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
  return `Opened ${path}${at ? ` at line ${at.from}` : ""} in Iko's editor.`;
}

function status(chat: string | null, onScreen: boolean): string {
  const { list, active } = tabsOf(useSites.getState(), chat ?? "");
  const { activeFilePath } = useFilesStore.getState();
  const { open } = usePanelsStore.getState();
  return JSON.stringify({
    projectOnScreen: onScreen,
    pages: list.flatMap((tab) => (tab.url ? [{ address: withoutQuery(tab.url), front: tab.id === active }] : [])),
    ...(onScreen && {
      fileOnScreen: activeFilePath,
      openPanels: Object.keys(PANELS).filter((name) => open.includes(PANELS[name])),
    }),
  });
}

/** What follows the path may be a key of the user's: not for the agent. */
function withoutQuery(url: string): string {
  const { origin, pathname } = new URL(url);
  return origin + pathname;
}
