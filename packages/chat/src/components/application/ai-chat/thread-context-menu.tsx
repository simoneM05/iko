import { Icon } from "@thock/ui/kit/primitives";
import { CHAT_COLORS, chatColor, setChatColor } from "../../../features/chat/chat-color";
import { isSingleUse } from "../../../features/chat/single-use";
import { useChatStore } from "../../../features/chat/store";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import Archive from "@thock/ui/icons/archive";
import Columns2 from "@thock/ui/icons/columns-2";
import Ellipsis from "@thock/ui/icons/ellipsis";
import Copy from "@thock/ui/icons/copy";
import FilePenLine from "@thock/ui/icons/file-pen-line";
import FolderOpen from "@thock/ui/icons/folder-open";
import Link from "@thock/ui/icons/link";
import ListChecks from "@thock/ui/icons/list-checks";
import RefreshCw from "@thock/ui/icons/refresh-cw";
import Palette from "@thock/ui/icons/palette";
import Pencil from "@thock/ui/icons/pencil";
import Pin from "@thock/ui/icons/pin";
import PinOff from "@thock/ui/icons/pin-off";
import Rows2 from "@thock/ui/icons/rows-2";
import SquarePlus from "@thock/ui/icons/square-plus";
import SquareTerminal from "@thock/ui/icons/square-terminal";
import Trash2 from "@thock/ui/icons/trash-2";
import { ContextMenu, type ContextMenuEntry } from "@thock/ui/components/context-menu";
import type { ThreadAction } from "./sidebar-types";
import { openSessionBeside, sessionFromThreadId, type OpenMode } from "../../../features/chat/split/store";
import { claudeResumeCommand } from "../../../features/chat/claude-resume-command";
import { isWeb } from "@thock/ipc/platform";
import { openLink } from "@thock/workbench/features/site/open-link";

export interface ThreadMenuState {
  x: number;
  y: number;
  threadId: string;
}

type MenuEntry = ContextMenuEntry | "separator";

/** Join non-empty entry groups with a separator between each. */
function joinSections(sections: MenuEntry[][]): MenuEntry[] {
  const entries: MenuEntry[] = [];
  for (const section of sections) {
    if (section.length === 0) continue;
    if (entries.length > 0) entries.push("separator");
    entries.push(...section);
  }
  return entries;
}

// threadId is by convention "<engine>/<sessionId>" (the sidebar row id); the
// engine part contains no "/".
function parseThreadTarget(threadId: string): { engine: string; sessionId: string } | null {
  const slash = threadId.indexOf("/");
  return slash > 0
    ? { engine: threadId.slice(0, slash), sessionId: threadId.slice(slash + 1) }
    : null;
}

/** What is used every day, the rest under "More", and deletion apart. */
function buildHostSections({
  threadId,
  isDraft,
  pinned,
  t,
  onThreadAction,
  onCopyId,
  onSelectMany,
}: {
  threadId: string;
  isDraft: boolean;
  pinned: boolean;
  t: TFunction;
  onThreadAction?: (id: string, action: ThreadAction) => void;
  onCopyId?: (id: string) => void;
  onSelectMany?: (id: string) => void;
}): MenuEntry[][] {
  const actions: MenuEntry[] = [];
  const more: MenuEntry[] = [];
  if (onThreadAction && !isDraft) {
    actions.push({
      id: "rename",
      label: t("chat.renameSession"),
      icon: <Pencil className="size-4" aria-hidden />,
      onSelect: () => onThreadAction(threadId, "rename"),
    });
  }
  if (onThreadAction && !isDraft) {
    const color = chatColor(threadId);
    actions.push(
      {
        id: "toggle-pin",
        label: t(pinned ? "chat.unpinWorkspace" : "chat.pinWorkspace"),
        icon: pinned ? <PinOff className="size-4" aria-hidden /> : <Pin className="size-4" aria-hidden />,
        onSelect: () => onThreadAction(threadId, "pin"),
      },
      {
        id: "color",
        label: t("chat.color.title"),
        icon: <Palette className="size-4" aria-hidden />,
        submenu: {
          as: "icons",
          items: [
            {
              id: "none",
              label: t("chat.color.none"),
              icon: <span aria-hidden className="size-4 rounded-full border border-current opacity-60" />,
              checked: color === null,
              onSelect: () => setChatColor(threadId, null),
            },
            ...CHAT_COLORS.map((name) => ({
              id: name,
              label: t(`chat.color.${name}`),
              icon: <span aria-hidden data-chat-color={name} className="size-4 rounded-full bg-(--k-chat-color)" />,
              checked: name === color,
              onSelect: () => setChatColor(threadId, name),
            })),
          ],
        },
      },
    );
  }
  if (onThreadAction && !isDraft) {
    actions.push({
      id: "single-use",
      label: t(isSingleUse(threadId) ? "chat.singleUse.keep" : "chat.singleUse.make"),
      icon: <Icon name="singleUse" />,
      title: t(isSingleUse(threadId) ? "chat.singleUse.onHint" : "chat.singleUse.offHint"),
      onSelect: () => onThreadAction(threadId, "singleUse"),
    });
  }
  if (onThreadAction && !isDraft) {
    actions.push({
      id: "archive",
      label: t("chat.archiveSession"),
      icon: <Archive className="size-4" aria-hidden />,
      onSelect: () => onThreadAction(threadId, "archive"),
    });
  }
  if (onSelectMany && !isDraft) {
    actions.push({
      id: "select-many",
      label: t("chat.select.start"),
      icon: <ListChecks className="size-4" aria-hidden />,
      onSelect: () => onSelectMany(threadId),
    });
  }
  if (onCopyId && !isDraft) {
    more.push({
      id: "copy-id",
      label: t("chat.copySessionId"),
      icon: <Copy className="size-4" aria-hidden />,
      onSelect: () => onCopyId(threadId),
    });
  }
  if (onThreadAction && !isDraft) {
    const target = parseThreadTarget(threadId);
    if (target && claudeResumeCommand(target.engine, target.sessionId)) {
      more.push({
        id: "copy-claude-resume",
        label: t("chat.copyClaudeResume"),
        icon: <SquareTerminal className="size-4" aria-hidden />,
        // Claude resumes by ID from any directory but keeps working in the current one.
        title: t("chat.copyClaudeResumeHint"),
        onSelect: () => onThreadAction(threadId, "copyClaudeResume"),
      });
    }
    more.push({
      id: "copy-path",
      label: t("chat.copySessionPath"),
      icon: <Link className="size-4" aria-hidden />,
      onSelect: () => onThreadAction(threadId, "copyPath"),
    });
    // Web access would open the file manager on the host, out of the remote user's sight.
    if (!isWeb) {
      more.push({
        id: "reveal",
        label: t("chat.revealSessionFile"),
        icon: <FolderOpen className="size-4" aria-hidden />,
        onSelect: () => onThreadAction(threadId, "reveal"),
      });
    }
    if (parseThreadTarget(threadId)?.engine !== "agy") {
      more.push({
        id: "edit-session",
        label: t("chat.editSession"),
        icon: <FilePenLine className="size-4" aria-hidden />,
        onSelect: () => onThreadAction(threadId, "edit"),
      });
    }
    more.push({
      id: "refresh-rendering",
      label: t("chat.refreshSessionRendering"),
      icon: <RefreshCw className="size-4" aria-hidden />,
      onSelect: () => onThreadAction(threadId, "refresh"),
    });
  }
  if (more.length > 0) {
    actions.push({
      id: "more",
      label: t("chat.moreActions"),
      icon: <Ellipsis className="size-4" aria-hidden />,
      submenu: { items: more },
    });
  }
  const danger: MenuEntry[] = onThreadAction
    ? [
        {
          id: "delete",
          label: t("chat.deleteSession"),
          icon: <Trash2 className="size-4" aria-hidden />,
          danger: true,
          onSelect: () => onThreadAction(threadId, "delete"),
        },
      ]
    : [];
  return [actions, danger];
}

/** Split entry on a session row: same as dragging this session to the
 *  left/right or top/bottom of the focused pane. */
function buildSplitEntries(
  threadId: string,
  t: TFunction,
  onOpenWith?: (id: string, mode: OpenMode) => void,
): MenuEntry[] {
  const session = sessionFromThreadId(threadId);
  if (!session) return [];
  if (onOpenWith) {
    // New window (#83): open in a new tab of the active pane, or beside it in a new pane.
    return [
      {
        id: "open-tab",
        label: t("chat.panes.openInNewTab"),
        icon: <SquarePlus className="size-4" aria-hidden />,
        onSelect: () => onOpenWith(threadId, "tab"),
      },
      {
        id: "open-beside",
        label: t("chat.panes.openBeside"),
        icon: <Columns2 className="size-4" aria-hidden />,
        onSelect: () => onOpenWith(threadId, "beside"),
      },
    ];
  }
  return [
    {
      id: "split-right",
      label: t("chat.splitRight"),
      icon: <Columns2 className="size-4" aria-hidden />,
      onSelect: () => openSessionBeside(session, "right"),
    },
    {
      id: "split-down",
      label: t("chat.splitDown"),
      icon: <Rows2 className="size-4" aria-hidden />,
      onSelect: () => openSessionBeside(session, "bottom"),
    },
  ];
}

/**
 * Right-click menu for sidebar session rows. Chrome (portal anchoring,
 * viewport clamping, Escape/outside dismissal) comes from the shared
 * ContextMenu; this component only owns the session action entries.
 * Rename/delete reuse the hover-icon funnel (the page's prompt/confirm
 * dialogs); copy writes the session id to the clipboard.
 */
export function ThreadContextMenu({
  menu,
  onClose,
  onThreadAction,
  onCopyId,
  onOpenWith,
  onSelectMany,
}: {
  menu: ThreadMenuState;
  onClose: () => void;
  onThreadAction?: (id: string, action: ThreadAction) => void;
  onCopyId?: (id: string) => void;
  /** Tab-aware open (new window); without it the menu offers the classic split entries. */
  onOpenWith?: (id: string, mode: OpenMode) => void;
  /** Starts choosing many conversations, this one first. */
  onSelectMany?: (id: string) => void;
}) {
  const { t } = useTranslation();
  const isDraft = menu.threadId.startsWith("new:");
  const pinned = useChatStore((s) => s.sessions.some((row) => row.pinned && `${row.engine}/${row.sessionId}` === menu.threadId));

  // Where the conversation's work is on GitHub, when it is there.
  const links = useChatStore((s) => {
    const row = s.sessions.find((row) => `${row.engine}/${row.sessionId}` === menu.threadId);
    return `${row?.pullUrl ?? ""}\n${row?.issueUrl ?? ""}`;
  });
  const [pullUrl, issueUrl] = links.split("\n");
  const github: MenuEntry[] = [
    { id: "open-pull", url: pullUrl, icon: "pullRequest" as const, label: "chat.openPull" },
    { id: "open-issue", url: issueUrl, icon: "issue" as const, label: "chat.openIssue" },
  ].flatMap(({ id, url, icon, label }) => (url ? [{ id, label: t(label, { number: url.split("/").pop() }), icon: <Icon name={icon} />, onSelect: () => openLink(url) }] : []));

  const hostSections = buildHostSections({
    threadId: menu.threadId,
    isDraft,
    pinned,
    t,
    onThreadAction,
    onCopyId,
    onSelectMany,
  });
  const entries = joinSections([
    buildSplitEntries(menu.threadId, t, onOpenWith),
    github,
    ...hostSections,
  ]);

  return (
    <ContextMenu
      x={menu.x}
      y={menu.y}
      ariaLabel={menu.threadId}
      entries={entries}
      onClose={onClose}
    />
  );
}
