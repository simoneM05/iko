import { PlainButton } from "@thock/ui/components/base/buttons/plain-button";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import type { GithubIssue } from "@thock/ipc/ipc";
import { Chip } from "@thock/ui/components/base/chips/chip";
import { Progress } from "@thock/ui/shadcn/progress";
import { cn } from "@thock/ui/shadcn/utils";
import { GroupHeading, useFacetName } from "./GroupHeading";
import { IssueRow } from "./IssueRow";
import { groupIssues, kindOf, statusOf } from "./kind";
import { LinkMenu } from "./LinkMenu";
import type { ViewProps } from "./ListView";
import { chainOf, mapOf, parentsOf, type IssueIndex, type LinkChoice, type PathNode } from "./map";
import { Face, IssueRef, KindTag, KindTile, StatusTag } from "./parts";
import { Section } from "./Section";
import { useLinkDrag, type LinkDrop } from "./use-link-drag";

/** Sub-issues done: GitHub's own count, which also covers those not loaded. */
function progressOf(parent: GithubIssue, index: IssueIndex) {
  if (parent.subTotal > 0) return { done: parent.subDone, total: parent.subTotal };
  const members = index.children.get(parent.number) ?? [];
  return { done: members.filter((i) => i.closed).length, total: members.length };
}

/**
 * Map: read from left to right. Each issue that unblocks others starts a line
 * of cards, and what opens next sits to its right, joined to it. Every issue
 * is drawn once, so lines never cross. What has no links is listed by area.
 * With several parents, chips narrow the Map to one of them. With `onLink`,
 * an issue dragged onto another is linked to it.
 */
export function MapView({ issues, index, onOpen, onLink }: Omit<ViewProps, "groupBy"> & { onLink?: (choice: LinkChoice) => void }) {
  const { t } = useTranslation();
  const [chosen, setChosen] = useState<number | null>(null);
  const parents = useMemo(() => parentsOf(index, issues), [index, issues]);
  // A filter can take the chosen parent away: back to everything.
  const scope = parents.some((p) => p.number === chosen) ? chosen : null;
  const map = useMemo(() => mapOf(index, issues, scope), [index, issues, scope]);
  // The card under the pointer or the focus: its chain stays lit.
  const [pointed, setPointed] = useState<number | null>(null);
  const [drop, setDrop] = useState<LinkDrop | null>(null);
  const named = (n: number) => `#${n} ${index.byNumber.get(n)?.title ?? ""}`;
  const { dragging, ghost, onPointerDown } = useLinkDrag({
    enabled: !!onLink,
    label: (from, over) => t("views.tracker.link.over", { from, to: named(over), interpolation: { escapeValue: false } }),
    onDrop: setDrop,
  });
  // While dragging nothing fades: every issue is a place to drop on.
  const chain = useMemo(
    () => (dragging === null && pointed !== null && index.byNumber.has(pointed) ? chainOf(pointed, index) : null),
    [dragging, pointed, index],
  );
  useEffect(() => {
    if (dragging !== null) setPointed(null);
  }, [dragging]);
  const point = (n: number | null) => dragging === null && setPointed(n);
  const areas = useMemo(() => groupIssues(map.free, "area", index), [map, index]);
  const parent = parents.length === 1 ? parents[0] : parents.find((p) => p.number === scope);
  const heading = "text-sm font-medium";
  return (
    <div className="@container flex flex-col gap-6" onPointerDown={onPointerDown}>
      {onLink && (map.paths.length > 0 || map.free.length > 1) && <p className="-mb-3 text-xs text-muted-foreground">{t("views.tracker.link.hint")}</p>}
      {dragging !== null && (
        <div
          ref={ghost}
          aria-hidden
          // Its place and text are the drag's (use-link-drag.ts).
          className="pointer-events-none fixed top-0 left-0 z-130 flex flex-col items-start gap-1.5"
        >
          <div className="rotate-2 rounded-lg bg-popover shadow-lg ring-1 ring-border" />
          <span hidden className="max-w-72 truncate rounded-md bg-primary px-2 py-1 text-xs font-medium text-primary-foreground shadow-md" />
        </div>
      )}
      {drop && (
        <LinkMenu
          drop={drop}
          index={index}
          onClose={() => setDrop(null)}
          onPick={(choice) => {
            setDrop(null);
            onLink?.(choice);
          }}
        />
      )}
      {(parents.length > 1 || parent) && (
        <div className="flex flex-col gap-3">
          {parents.length > 1 && (
            <div role="group" aria-label={t("views.tracker.maps")} className="flex flex-wrap gap-1.5">
              <Chip selected={scope === null} onClick={() => setChosen(null)}>
                {t("views.tracker.allMaps")}
              </Chip>
              {parents.map((p) => (
                <Chip key={p.number} selected={scope === p.number} onClick={() => setChosen(p.number)} title={p.title}>
                  <span className="max-w-48 truncate">{p.title}</span>
                </Chip>
              ))}
            </div>
          )}
          {parent && <ParentLine parent={parent} index={index} onOpen={onOpen} />}
        </div>
      )}
      {map.paths.length > 0 && (
        <section className="flex flex-col gap-2">
          <h3 className={heading}>{t("views.tracker.startHere")}</h3>
          {/* Short chains share a row; long ones scroll sideways, the page does not. */}
          <ul role="list" className="-mx-1 flex flex-wrap gap-x-8 gap-y-5 overflow-x-auto px-1 py-1">
            {map.paths.map((node) => (
              <li key={node.issue.number}>
                <PathTree node={node} index={index} first chain={chain} onPoint={point} onOpen={onOpen} />
              </li>
            ))}
          </ul>
        </section>
      )}
      {areas.length > 0 && (
        <section className="flex flex-col gap-2">
          <h3 className={heading}>
            {t("views.tracker.unlinked")}
            <span className="ml-2 font-normal text-muted-foreground tabular-nums">{map.free.length}</span>
          </h3>
          <div className="gap-8 @2xl:columns-2 @5xl:columns-3">
            {areas.map((group) => (
              <AreaList key={group.key} area={group.key} issues={group.issues} onOpen={onOpen} />
            ))}
          </div>
        </section>
      )}
      {map.done.length > 0 && (
        <Section defaultOpen={false} heading={<GroupHeading facet="status" value="done" count={map.done.length} />}>
          <ul role="list" className="divide-y divide-border/60">
            {map.done.map((issue) => (
              <IssueRow key={issue.number} issue={issue} index={index} showStatus={false} onOpen={onOpen} />
            ))}
          </ul>
        </Section>
      )}
    </div>
  );
}

function ParentLine({ parent, index, onOpen }: { parent: GithubIssue; index: IssueIndex; onOpen: (n: number) => void }) {
  const { t } = useTranslation();
  const progress = progressOf(parent, index);
  return (
    <div
      data-map-issue={parent.number}
      data-issue={parent.number}
      className={cn("-mx-2 flex w-fit max-w-full flex-wrap items-center gap-x-3 gap-y-1 rounded-md px-2 py-1 text-xs text-muted-foreground", DRAG)}
    >
      <KindTag issue={parent} className="shrink-0" />
      <span className="max-w-full min-w-0 text-sm text-foreground">
        <IssueRef number={parent.number} issue={parent} withTitle onOpen={onOpen} />
      </span>
      <Progress value={progress.total ? (progress.done / progress.total) * 100 : 0} className="h-1.5 w-24" aria-label={t("views.tracker.progress")} />
      <span className="tabular-nums">{t("views.tracker.doneOf", progress)}</span>
    </div>
  );
}

/** An area's independent issues: names only, the rest is one click away. */
function AreaList({ area, issues, onOpen }: { area: string; issues: GithubIssue[]; onOpen: (n: number) => void }) {
  const name = useFacetName();
  return (
    <div className="mb-5 break-inside-avoid">
      <h4 className="pb-1 text-xs font-medium text-muted-foreground">
        {name("area", area)} <span className="font-normal tabular-nums">{issues.length}</span>
      </h4>
      <ul role="list">
        {issues.map((issue) => (
          <li key={issue.number}>
            <PlainButton
              title={issue.title}
              aria-label={`#${issue.number} ${issue.title}`}
              data-map-issue={issue.number}
              data-issue={issue.number}
              onClick={() => onOpen(issue.number)}
              className={cn(
                "-mx-1.5 flex min-h-8 w-[calc(100%+0.75rem)] cursor-pointer items-center gap-2 rounded-md px-1.5 text-left text-sm outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                DRAG,
              )}
            >
              <KindTile kind={kindOf(issue)} />
              <span className="min-w-0 flex-1 truncate">{issue.title}</span>
              <span className="shrink-0 text-xs text-muted-foreground tabular-nums">#{issue.number}</span>
            </PlainButton>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The issue being dragged, and the one it would land on. */
const DRAG = "select-none data-dragged:opacity-40 data-drop:bg-accent data-drop:ring-2 data-drop:ring-primary data-drop:ring-inset";

interface PathProps {
  node: PathNode;
  index: IssueIndex;
  first?: boolean;
  /** What to keep lit; null when nothing is pointed at. */
  chain: ReadonlySet<number> | null;
  onPoint: (n: number | null) => void;
  onOpen: (n: number) => void;
}

/** Opaque, because pieces of a line overlap; a lit piece goes on top. */
const lineLook = (lit: boolean) =>
  cn("absolute transition-colors duration-150", lit ? "z-1 border-foreground" : "border-[color-mix(in_oklab,var(--muted-foreground)_55%,var(--background))]");

/** An issue's card and, to its right, what it opens. Lines meet a card 24px
 *  from its top, whatever its height. */
function PathTree(props: PathProps) {
  const { node, chain } = props;
  const lit = (child: PathNode) => !!chain?.has(node.issue.number) && chain.has(child.issue.number);
  return (
    <div className="flex items-start">
      <PathCard {...props} />
      {node.children.length > 0 && (
        <ul role="list">
          {node.children.map((child, i) => {
            const last = i === node.children.length - 1;
            return (
              <li key={child.issue.number} className={cn("relative pl-8", !last && "pb-2")}>
                {!last && <span aria-hidden className={cn(lineLook(node.children.slice(i + 1).some(lit)), "bottom-0 left-4 border-l", i === 0 ? "top-6" : "top-0")} />}
                {i === 0 && <span aria-hidden className={cn(lineLook(node.children.some(lit)), "top-6 left-0 w-4 border-t")} />}
                <span aria-hidden className={cn(lineLook(lit(child)), i === 0 ? "top-6 left-4 w-4 border-t" : "top-0 left-4 h-6 w-4 rounded-bl-md border-b border-l")} />
                <span aria-hidden className={cn(lineLook(lit(child)), "top-[21px] left-[25px] size-[7px] rotate-45 border-t border-r")} />
                <PathTree {...props} first={false} node={child} />
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function PathCard({ node, index, first, chain, onPoint, onOpen }: PathProps) {
  const { t } = useTranslation();
  const { issue } = node;
  const doing = statusOf(issue, index) === "doing";
  return (
    <div
      data-map-issue={issue.number}
      data-issue={issue.number}
      onMouseEnter={() => onPoint(issue.number)}
      onMouseLeave={() => onPoint(null)}
      onFocus={() => onPoint(issue.number)}
      onBlur={() => onPoint(null)}
      data-faded={(chain && !chain.has(issue.number)) || undefined}
      className={cn(
        // The fade waits a moment, so crossing the Map does not flicker.
        "relative flex min-h-12 w-58 shrink-0 gap-2 rounded-lg border px-2.5 py-2 transition-[background-color,opacity] duration-150 data-faded:opacity-35 data-faded:delay-150 hover:bg-accent has-[button:focus-visible]:ring-2 has-[button:focus-visible]:ring-ring",
        first ? "border-muted-foreground/40 bg-muted" : "bg-card",
        !node.matches && "border-dashed bg-transparent",
        DRAG,
      )}
    >
      <KindTile kind={kindOf(issue)} />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <PlainButton
          title={issue.title}
          aria-label={`#${issue.number} ${issue.title}`}
          onClick={() => onOpen(issue.number)}
          className={cn(
            "line-clamp-3 cursor-pointer text-left text-[13px] leading-4 after:absolute after:inset-0 focus-visible:ring-0",
            first && "font-medium",
            !node.matches && "text-muted-foreground",
          )}
        >
          {issue.title}
        </PlainButton>
        <span className="flex flex-wrap items-center gap-x-2 text-xs leading-4 text-muted-foreground">
          <span className="tabular-nums">#{issue.number}</span>
          {first && <span className="tabular-nums">{t("views.tracker.unblocksCount", { count: node.unblocks })}</span>}
          {doing && <StatusTag status="doing" />}
          {node.alsoWaits.length > 0 && (
            <span>
              {t("views.tracker.waitsAlso")}
              {node.alsoWaits.map((n) => (
                <IssueRef key={n} number={n} issue={index.byNumber.get(n)} onOpen={onOpen} />
              ))}
            </span>
          )}
        </span>
      </div>
      {issue.assignees.length > 0 && <Face login={issue.assignees[0]} />}
    </div>
  );
}
