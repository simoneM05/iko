import { useId, useState, type MouseEvent, type ReactNode } from "react";
import { motion } from "motion/react";
import type { ContextMenuItems } from "@thock/ui/components/context-menu";
import { openMenu } from "@thock/ui/components/menu-host";
import { PlainButton } from "@thock/ui/components/base/buttons/plain-button";
import { Item, ItemFacts, ItemHead, ItemTitle } from "@thock/ui/kit/item";
import type { IconName } from "@thock/ui/kit/icons";
import { Icon, kx } from "@thock/ui/kit/primitives";
import { TreeChevron } from "@thock/ui/kit/tree";

/** One size for what is named, whatever it is, and one for what is known of it:
 *  the order comes from where things are, not from how they look. */
export const NAME = "text-ui";
export const LABEL = "text-ui font-medium text-fg-1";
export const FACT = "text-[12.5px] text-fg-3";

/** The rows under a title. */
export const NEST = "flex min-w-0 flex-col gap-0.5 pl-[21px]";

/** What every row is, so that it is not taken for a chat. */
const BRANCH = <Icon name="branch" className="size-[13px] shrink-0 text-fg-3 opacity-70 group-aria-[current]:opacity-100" />;

/** Something is under way, in the place of a sign. */
export const Spinner = () => <Icon name="working" className="size-[13px] shrink-0 animate-spin motion-reduce:animate-none" />;

/** The line of a row. One that `moves` is the same wherever the list puts it:
 *  it travels there, over the others, which are not seen through it. */
export function Line({ moves, landed = false, onContextMenu, children }: { moves?: string; landed?: boolean; onContextMenu: (event: MouseEvent) => void; children: ReactNode }) {
  if (moves === undefined) return <li className="relative" onContextMenu={onContextMenu}>{children}</li>;
  return <motion.li layout="position" layoutId={moves} data-branch={moves} className={kx("relative", landed && "z-10 rounded-[9px] bg-panel")} onContextMenu={onContextMenu}>{children}</motion.li>;
}

/** A branch: its name and who works on it, where it is under them. What can be done with it is behind the right button. */
export function Row({ label, title = label, mark = BRANCH, who, tone = "text-fg-2 group-hover:text-fg-1", project, facts, end, opened, landed, moves, entries, onOpen }: {
  label: string;
  title?: string;
  /** When it is not a branch. */
  mark?: ReactNode;
  /** The agent at work on it. */
  who?: ReactNode;
  /** The colour of the name. */
  tone?: string;
  /** Named only when the list has more than one. */
  project?: string;
  /** After the project, or in its place. */
  facts?: ReactNode;
  end?: ReactNode;
  opened: boolean;
  /** It has just come here. */
  landed?: boolean;
  /** What it is known by when it goes to another group. */
  moves?: string;
  entries: () => ContextMenuItems;
  onOpen: () => void;
}) {
  return (
    <Line moves={moves} landed={landed} onContextMenu={(event) => openMenu(event, label, entries())}>
      <Item size="tall" data-git-row tone={opened ? "own" : "plain"} aria-current={opened || undefined} title={title} onClick={onOpen} className={kx("cursor-pointer", opened && "bg-fg-1/10", landed && "k-row-flash")}>
        <ItemHead>
          {mark}
          <ItemTitle className={kx(NAME, opened ? "text-fg-1" : tone)}>{label}</ItemTitle>
          {who && <span className="ml-auto flex shrink-0">{who}</span>}
        </ItemHead>
        {(project || facts || end) && (
          <ItemFacts>
            {project && <span className={kx("truncate", FACT)}>{project}</span>}
            {facts}
            {end && <span className={kx("ml-auto flex shrink-0 items-center gap-1.5", FACT)}>{end}</span>}
          </ItemFacts>
        )}
      </Item>
    </Line>
  );
}

/** What needs nothing: its name on one line, quiet. */
export function LineRow({ label, title = label, mark = BRANCH, who, end, opened, landed, moves, entries, onOpen }: {
  label: string;
  title?: string;
  /** When it is not a branch. */
  mark?: ReactNode;
  /** The agent at work on it. */
  who?: ReactNode;
  end?: ReactNode;
  opened: boolean;
  /** It has just come here. */
  landed?: boolean;
  /** What it is known by when it goes to another group. */
  moves?: string;
  entries: () => ContextMenuItems;
  onOpen: () => void;
}) {
  return (
    <Line moves={moves} landed={landed} onContextMenu={(event) => openMenu(event, label, entries())}>
      <Item data-git-row tone={opened ? "own" : "quiet"} aria-current={opened || undefined} title={title} onClick={onOpen} className={kx("h-8 cursor-pointer", opened && "bg-fg-1/10", landed && "k-row-flash")}>
        {mark}
        <ItemTitle>{label}</ItemTitle>
        {who}
        {end && <span className={kx("max-w-[45%] shrink-0 truncate", FACT)}>{end}</span>}
      </Item>
    </Line>
  );
}

/** Rows that need the same thing, which is their title: they are one step in
 *  from it, and it closes over them. */
export function Group({ icon, turning = false, title, count, quiet, children }: { icon?: IconName; turning?: boolean; title: string; count?: number; quiet: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(true);
  return (
    <section aria-label={title}>
      <h3>
        <PlainButton data-git-row aria-expanded={open} onClick={() => setOpen(!open)} className={kx("group flex h-8 w-full cursor-pointer items-center gap-2 rounded-[9px] px-2 text-left hover:bg-hover", LABEL)}>
          {icon && <Icon name={icon} className={kx("size-[13px] shrink-0", quiet ? "text-fg-3" : "text-fg-1", turning && "animate-spin [animation-duration:2.4s] motion-reduce:animate-none")} />}
          {title}
          {count !== undefined && <span className={kx("k-tnum font-normal", FACT)}>{count}</span>}
          <span className={kx("ml-auto flex", open && "opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100")}><TreeChevron open={open} /></span>
        </PlainButton>
      </h3>
      {open && <ul className={NEST}>{children}</ul>}
    </section>
  );
}

const SHELF = "flex h-8 w-full cursor-pointer items-center gap-2 rounded-[9px] px-2 text-left text-ui text-panel-dim hover:bg-hover hover:text-fg-1";

/** What is looked for now and then, at the bottom: opens something by itself. */
export const ShelfButton = ({ icon, title, opened, onOpen }: { icon?: ReactNode; title: string; opened: boolean; onOpen: () => void }) => (
  <PlainButton data-git-row aria-current={opened || undefined} onClick={onOpen} className={kx(SHELF, opened && "bg-fg-1/10 text-fg-1")}>{icon}<span className="truncate">{title}</span></PlainButton>
);

/** The same, with a list that unfolds under it. */
export function Shelf({ icon, title, count, children }: { icon: ReactNode; title: string; count?: number; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <section aria-label={title}>
      <PlainButton data-git-row aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)} className={kx(SHELF, open && "text-fg-1")}>
        {icon}
        <span className="min-w-0 flex-1 truncate">{title}</span>
        {count !== undefined && <span className="k-tnum text-[12.5px] text-fg-3">{count}</span>}
        <TreeChevron open={open} />
      </PlainButton>
      <div id={id} hidden={!open} className="pb-1">{open && children}</div>
    </section>
  );
}
