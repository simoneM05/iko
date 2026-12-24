import { PlainButton } from "@thock/ui/components/base/buttons/plain-button";
import { useTranslation } from "react-i18next";
import type { LucideIcon } from "lucide-react";
import BookOpen from "lucide-react/dist/esm/icons/book-open";
import Bug from "lucide-react/dist/esm/icons/bug";
import CircleCheck from "lucide-react/dist/esm/icons/circle-check";
import Circle from "lucide-react/dist/esm/icons/circle";
import CircleSlash from "lucide-react/dist/esm/icons/circle-slash";
import Contrast from "lucide-react/dist/esm/icons/contrast";
import FlaskConical from "lucide-react/dist/esm/icons/flask-conical";
import MapIcon from "lucide-react/dist/esm/icons/map";
import MessageCircleQuestion from "lucide-react/dist/esm/icons/message-circle-question-mark";
import Scale from "lucide-react/dist/esm/icons/scale";
import Search from "lucide-react/dist/esm/icons/search";
import Sparkles from "lucide-react/dist/esm/icons/sparkles";
import SquareCheckBig from "lucide-react/dist/esm/icons/square-check-big";
import StickyNote from "lucide-react/dist/esm/icons/sticky-note";
import type { GithubIssue } from "@thock/ipc/ipc";
import { useGithubAvatarUrl } from "@thock/chat/features/chat/workspace-avatars";
import { Avatar, AvatarFallback, AvatarImage } from "@thock/ui/shadcn/avatar";
import { cn } from "@thock/ui/shadcn/utils";
import { areaName, customType, kindOf, type Kind, type Status } from "./kind";

/**
 * Small pieces every Tracker view repeats. Two icon families that cannot be
 * mistaken for each other: a kind is a coloured tile, a status a bare circle.
 * Neither appears without its word next to it.
 */

/** Change a kind's look here and nowhere else. */
const KIND_LOOK: Record<Kind, { icon: LucideIcon; tone: string }> = {
  bug: { icon: Bug, tone: "bg-red-500/15 text-red-600 dark:text-red-400" },
  feature: { icon: Sparkles, tone: "bg-violet-500/15 text-violet-600 dark:text-violet-400" },
  task: { icon: SquareCheckBig, tone: "bg-blue-500/15 text-blue-600 dark:text-blue-400" },
  decision: { icon: Scale, tone: "bg-amber-500/20 text-amber-700 dark:text-amber-400" },
  research: { icon: Search, tone: "bg-cyan-500/15 text-cyan-700 dark:text-cyan-400" },
  prototype: { icon: FlaskConical, tone: "bg-pink-500/15 text-pink-600 dark:text-pink-400" },
  map: { icon: MapIcon, tone: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400" },
  question: { icon: MessageCircleQuestion, tone: "bg-orange-500/15 text-orange-700 dark:text-orange-400" },
  docs: { icon: BookOpen, tone: "bg-slate-500/15 text-slate-600 dark:text-slate-300" },
  other: { icon: StickyNote, tone: "bg-muted text-muted-foreground" },
};

const STATUS_LOOK: Record<Status, { icon: LucideIcon; tone: string }> = {
  doing: { icon: Contrast, tone: "text-amber-600 dark:text-amber-400" },
  ready: { icon: Circle, tone: "text-emerald-600 dark:text-emerald-400" },
  blocked: { icon: CircleSlash, tone: "text-red-600 dark:text-red-400" },
  done: { icon: CircleCheck, tone: "text-muted-foreground" },
};

/** Decorative: always next to the kind's name. */
export function KindTile({ kind }: { kind: Kind }) {
  const { icon: Glyph, tone } = KIND_LOOK[kind];
  return (
    <span aria-hidden className={cn("inline-flex size-[18px] shrink-0 items-center justify-center rounded-[5px]", tone)}>
      <Glyph className="size-3" strokeWidth={2.25} />
    </span>
  );
}

/** The kind as tile and name; nothing when the issue does not have one. */
export function KindTag({ issue, className }: { issue: GithubIssue; className?: string }) {
  const { t } = useTranslation();
  const kind = kindOf(issue);
  const custom = customType(issue);
  if (kind === "other" && !custom) return null;
  return (
    <span className={cn("inline-flex min-w-0 items-center gap-1.5", className)}>
      <KindTile kind={kind} />
      <span className="truncate">{custom ?? t(`views.tracker.kind.${kind}`)}</span>
    </span>
  );
}

/** Decorative: always next to the status's name. */
export function StatusIcon({ status, className }: { status: Status; className?: string }) {
  const { icon: Glyph, tone } = STATUS_LOOK[status];
  return <Glyph aria-hidden className={cn("size-4 shrink-0", tone, className)} />;
}

export function StatusTag({ status, className }: { status: Status; className?: string }) {
  const { t } = useTranslation();
  return (
    <span className={cn("inline-flex items-center gap-1.5 whitespace-nowrap", className)}>
      <StatusIcon status={status} />
      {t(`views.tracker.status.${status}`)}
    </span>
  );
}

/** GitHub picture from Thock's local cache; a coloured initial until it is
 *  there. Decorative: the name is next to it or on `People`. */
export function Face({ login }: { login: string }) {
  const url = useGithubAvatarUrl(login || null, 20);
  return (
    <Avatar aria-hidden className="size-5">
      {url && <AvatarImage src={url} alt="" />}
      <AvatarFallback className="bg-sky-600 text-[10px] font-semibold text-white uppercase">{login.slice(0, 1)}</AvatarFallback>
    </Avatar>
  );
}

/** One person by picture and name, more as pictures with every name on hover
 *  and for screen readers. */
export function People({ logins, className }: { logins: string[]; className?: string }) {
  if (logins.length === 0) return null;
  const names = logins.join(", ");
  return (
    <span className={cn("inline-flex min-w-0 items-center gap-1.5", className)} title={names}>
      <span className="flex shrink-0 -space-x-1.5">
        {logins.slice(0, 3).map((login) => (
          <Face key={login} login={login} />
        ))}
      </span>
      <span className={logins.length === 1 ? "truncate" : "sr-only"}>{names}</span>
      {logins.length > 3 && <span aria-hidden>+{logins.length - 3}</span>}
    </span>
  );
}

const HEX = /^[0-9a-f]{6}$/i;

export function LabelDot({ color }: { color: string }) {
  return <span aria-hidden className="size-2 shrink-0 rounded-full bg-muted-foreground" style={HEX.test(color) ? { background: `#${color}` } : undefined} />;
}

export function LabelTag({ name, color }: { name: string; color: string }) {
  return (
    <span className="inline-flex max-w-full min-w-0 items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs">
      <LabelDot color={color} />
      <span className="truncate">{areaName(name)}</span>
    </span>
  );
}

/** "#12", with the title when there is room, opening that issue. */
export function IssueRef(props: { number: number; issue?: GithubIssue; withTitle?: boolean; onOpen: (n: number) => void }) {
  const { issue } = props;
  return (
    <PlainButton
      disabled={!issue}
      title={issue?.title}
      onClick={() => props.onOpen(props.number)}
      className={cn(
        "relative inline-flex max-w-full min-w-0 items-center gap-1.5 rounded px-1 tabular-nums outline-none enabled:cursor-pointer enabled:hover:bg-accent enabled:hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring",
        props.withTitle && "py-1 text-left",
      )}
    >
      <span className={cn("shrink-0", props.withTitle && "text-muted-foreground")}>#{props.number}</span>
      {props.withTitle && issue && (
        <span className={cn("truncate", issue.closed && "text-muted-foreground line-through")}>{issue.title}</span>
      )}
    </PlainButton>
  );
}
