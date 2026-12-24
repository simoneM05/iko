import { useState, type MouseEvent } from "react";
import { useTranslation } from "react-i18next";
import CircleCheck from "lucide-react/dist/esm/icons/circle-check";
import Copy from "lucide-react/dist/esm/icons/copy";
import ExternalLink from "lucide-react/dist/esm/icons/external-link";
import Link from "lucide-react/dist/esm/icons/link";
import MessageSquarePlus from "lucide-react/dist/esm/icons/message-square-plus";
import PanelTopOpen from "lucide-react/dist/esm/icons/panel-top-open";
import RotateCcw from "lucide-react/dist/esm/icons/rotate-ccw";
import { copyText } from "@thock/ipc/clipboard";
import type { GithubIssue } from "@thock/ipc/ipc";
import { openExternal } from "@thock/ipc/platform";
import { ContextMenu, type ContextMenuEntry } from "@thock/ui/components/context-menu";
import type { IssueIndex } from "./map";

interface Place {
  number: number;
  x: number;
  y: number;
}

/** The right click of every view: one handler on their container finds the
 *  issue under the pointer (`data-issue`). The keyboard's menu key has no
 *  pointer, so the menu opens under the focused issue. */
export function useIssueMenu() {
  const [place, setPlace] = useState<Place | null>(null);
  const onContextMenu = (e: MouseEvent) => {
    const el = (e.target as Element).closest<HTMLElement>("[data-issue]");
    if (!el) return;
    e.preventDefault();
    const r = el.getBoundingClientRect();
    const inside = e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
    setPlace({ number: Number(el.dataset.issue), ...(inside ? { x: e.clientX, y: e.clientY } : { x: r.left + 12, y: r.bottom }) });
  };
  return { place, onContextMenu, close: () => setPlace(null) };
}

export function IssueMenu(props: {
  place: Place;
  index: IssueIndex;
  canEdit: boolean;
  onClose: () => void;
  onOpen: (n: number) => void;
  onWork: (n: number) => void;
  onState: (issue: GithubIssue, closed: boolean) => void;
}) {
  const { t } = useTranslation();
  const { place, onClose } = props;
  const issue = props.index.byNumber.get(place.number);
  if (!issue) return null;
  const entry = (id: string, label: string, Glyph: typeof Copy, run: () => void): ContextMenuEntry => ({
    id,
    label: t(label),
    icon: <Glyph className="size-4" />,
    onSelect: () => {
      onClose();
      run();
    },
  });
  const entries: (ContextMenuEntry | "separator")[] = [
    entry("open", "views.tracker.menu.open", PanelTopOpen, () => props.onOpen(issue.number)),
    ...(issue.closed ? [] : [entry("work", "views.tracker.work", MessageSquarePlus, () => props.onWork(issue.number))]),
    "separator",
    entry("github", "views.tracker.openOnGithub", ExternalLink, () => void openExternal(issue.url)),
    entry("link", "views.tracker.menu.copyLink", Link, () => void copyText(issue.url)),
    entry("title", "views.tracker.menu.copyTitle", Copy, () => void copyText(`#${issue.number} ${issue.title}`)),
    ...(props.canEdit
      ? ([
          "separator",
          issue.closed
            ? entry("reopen", "views.tracker.reopenIssue", RotateCcw, () => props.onState(issue, false))
            : entry("close", "views.tracker.closeIssue", CircleCheck, () => props.onState(issue, true)),
        ] as const)
      : []),
  ];
  return <ContextMenu key={`${place.number}:${place.x}:${place.y}`} x={place.x} y={place.y} ariaLabel={`#${issue.number} ${issue.title}`} entries={entries} onClose={onClose} />;
}
