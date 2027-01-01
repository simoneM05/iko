import { PlainButton } from "@thock/ui/components/base/buttons/plain-button";
import { useTranslation } from "react-i18next";
import type { IconType } from "@thock/ui/icons/icon";
import BookOpen from "@thock/ui/icons/book-open";
import Bug from "@thock/ui/icons/bug";
import CircleCheck from "@thock/ui/icons/circle-check";
import Circle from "@thock/ui/icons/circle";
import CircleSlash from "@thock/ui/icons/circle-slash";
import Contrast from "@thock/ui/icons/contrast";
import FlaskConical from "@thock/ui/icons/flask-conical";
import MapIcon from "@thock/ui/icons/map";
import MessageCircleQuestion from "@thock/ui/icons/message-circle-question-mark";
import Scale from "@thock/ui/icons/scale";
import Search from "@thock/ui/icons/search";
import Sparkles from "@thock/ui/icons/sparkles";
import SquareCheckBig from "@thock/ui/icons/square-check-big";
import StickyNote from "@thock/ui/icons/sticky-note";
import type { GithubIssue } from "@thock/ipc/ipc";
import { useGithubAvatarUrl } from "@thock/chat/features/chat/workspace-avatars";
import { Avatar, AvatarFallback, AvatarImage } from "@thock/ui/shadcn/avatar";
import { cn } from "@thock/ui/shadcn/utils";
import { areaName, customType, kindOf, type Kind, type Status } from "./kind";

/**
 * Small pieces the board and the dialogs repeat. A kind and a status never
 * appear without their word: next to them, or for screen readers on a card.
 */

/** Change a kind's look here and nowhere else. */
const KIND_LOOK: Record<Kind, { icon: IconType; tile: string; tone: string }> = {
  bug: { icon: Bug, tile: "bg-red-500/15", tone: "text-red-600 dark:text-red-400" },
  feature: { icon: Sparkles, tile: "bg-violet-500/15", tone: "text-violet-600 dark:text-violet-400" },
  task: { icon: SquareCheckBig, tile: "bg-blue-500/15", tone: "text-blue-600 dark:text-blue-400" },
  decision: { icon: Scale, tile: "bg-amber-500/20", tone: "text-amber-700 dark:text-amber-400" },
  research: { icon: Search, tile: "bg-cyan-500/15", tone: "text-cyan-700 dark:text-cyan-400" },
  prototype: { icon: FlaskConical, tile: "bg-pink-500/15", tone: "text-pink-600 dark:text-pink-400" },
  map: { icon: MapIcon, tile: "bg-emerald-500/15", tone: "text-emerald-700 dark:text-emerald-400" },
  question: { icon: MessageCircleQuestion, tile: "bg-orange-500/15", tone: "text-orange-700 dark:text-orange-400" },
  docs: { icon: BookOpen, tile: "bg-slate-500/15", tone: "text-slate-600 dark:text-slate-300" },
  other: { icon: StickyNote, tile: "bg-muted", tone: "text-muted-foreground" },
};

const STATUS_LOOK: Record<Status, { icon: IconType; tone: string }> = {
  doing: { icon: Contrast, tone: "text-amber-600 dark:text-amber-400" },
  ready: { icon: Circle, tone: "text-emerald-600 dark:text-emerald-400" },
  blocked: { icon: CircleSlash, tone: "text-red-600 dark:text-red-400" },
  done: { icon: CircleCheck, tone: "text-muted-foreground" },
};

/** Decorative: always next to the kind's name. */
export function KindTile({ kind }: { kind: Kind }) {
  const { icon: Glyph, tile, tone } = KIND_LOOK[kind];
  return (
    <span aria-hidden className={cn("inline-flex size-[18px] shrink-0 items-center justify-center rounded-[5px]", tile, tone)}>
      <Glyph className="size-3" />
    </span>
  );
}

/** The bare icon in its colour, before a card's title. Decorative too. */
export function KindGlyph({ kind, className }: { kind: Kind; className?: string }) {
  const { icon: Glyph, tone } = KIND_LOOK[kind];
  return <Glyph aria-hidden className={cn("size-[13px] shrink-0", tone, className)} />;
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
 *  and for screen readers; `faceOnly` does the same with one. */
export function People({ logins, className, faceOnly }: { logins: string[]; className?: string; faceOnly?: boolean }) {
  if (logins.length === 0) return null;
  const names = logins.join(", ");
  return (
    <span className={cn("inline-flex min-w-0 items-center gap-1.5", className)} title={names}>
      <span className="flex shrink-0 -space-x-1.5">
        {logins.slice(0, 3).map((login) => (
          <Face key={login} login={login} />
        ))}
      </span>
      <span className={logins.length === 1 && !faceOnly ? "truncate" : "sr-only"}>{names}</span>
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
