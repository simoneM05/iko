/** A group of projects: its name is changed where it is written, its folders
 *  can come from another group, its handle moves the whole group. */
import { useId, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import GripVertical from "@thock/ui/icons/grip-vertical";
import { FOCUS, TILE_GRID } from "@thock/ui/components/application/settings/page-kit";
import { cn } from "@thock/ui/shadcn/utils";
import { SecondPressPill, useSecondPress } from "./second-press";

/** `check` says what is wrong with a name, or null. */
type CheckName = (name: string) => string | null;

/** Enter and leaving the field save; Esc puts the old name back. A name that
 *  cannot be used stays written, with the reason under it. */
function GroupName({ name, check, onSave, onGiveUp, autoFocus = false }: {
  name: string;
  check: CheckName;
  onSave: (name: string) => void;
  /** A new group left without a name. */
  onGiveUp?: () => void;
  autoFocus?: boolean;
}) {
  const { t } = useTranslation();
  const reasonId = useId();
  const [text, setText] = useState<string | null>(null);
  const [wrong, setWrong] = useState<string | null>(null);
  // What the handlers read: Enter also leaves the field, before a new render.
  const written = useRef<string | null>(null);
  const write = (next: string | null) => {
    written.current = next;
    setText(next);
    setWrong(null);
  };
  const save = (): boolean => {
    const next = written.current?.trim();
    if (next === undefined || (next === name && name !== "")) {
      write(null);
      return name !== "";
    }
    const reason = check(next);
    if (reason) {
      setWrong(reason);
      return false;
    }
    write(null);
    onSave(next);
    return true;
  };
  const shown = text ?? name;
  return (
    <>
      <span className="-ml-2 inline-grid h-8 max-w-[300px] min-w-[60px] items-center text-base font-semibold tracking-[-0.01em]">
        <span aria-hidden className="invisible col-start-1 row-start-1 overflow-hidden px-2 whitespace-pre">{shown || t("pages.projects.groupName")}</span>
        <input
          value={shown}
          autoFocus={autoFocus}
          size={1}
          spellCheck={false}
          autoComplete="off"
          aria-label={t("pages.projects.groupName")}
          aria-invalid={wrong !== null}
          aria-describedby={wrong ? reasonId : undefined}
          placeholder={t("pages.projects.groupName")}
          onChange={(event) => write(event.target.value)}
          onBlur={() => {
            if (onGiveUp && !written.current?.trim()) onGiveUp();
            else save();
          }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === "Enter") {
              event.preventDefault();
              if (written.current === null && onGiveUp) written.current = "";
              if (save()) event.currentTarget.blur();
            } else if (event.key === "Escape") {
              // Only the field: the settings stay open.
              event.preventDefault();
              event.stopPropagation();
              write(null);
              if (onGiveUp) onGiveUp();
              else event.currentTarget.blur();
            }
          }}
          className="col-start-1 row-start-1 h-8 w-full min-w-0 rounded-[9px] bg-transparent px-2 transition-colors outline-none placeholder:text-muted-foreground hover:bg-foreground/6 focus:bg-foreground/8"
        />
      </span>
      {wrong ? <span id={reasonId} role="alert" className="order-last w-full pb-1 text-small">{wrong}</span> : null}
    </>
  );
}

/** Seen with the pointer on the group or the focus on it; always on touch. */
const ON_GROUP = "transition-[opacity,background-color] [@media(hover:hover)]:opacity-0 group-hover/group:opacity-100 focus-visible:opacity-100";
const HEAD = "mb-2 flex min-h-9 flex-wrap items-center gap-1.5";
const PLACE = "group/group relative scroll-mt-6 rounded-[22px] transition-[box-shadow,background-color] duration-150 data-[drop-hover=true]:bg-foreground/4 data-[drop-hover=true]:shadow-[0_0_0_8px_color-mix(in_oklab,var(--foreground)_4%,transparent),0_0_0_9.5px_color-mix(in_oklab,var(--foreground)_30%,transparent)]";

function Folders({ problem, children }: { problem: string | null; children: ReactNode }) {
  return (
    <>
      {problem ? <p role="alert" className="mb-3 text-small wrap-anywhere">{problem}</p> : null}
      <ul className={TILE_GRID}>{children}</ul>
    </>
  );
}

export function EmptyGroup() {
  const { t } = useTranslation();
  return <li className="col-span-full grid h-[110px] place-items-center rounded-[18px] border-[1.5px] border-dashed border-border text-small text-muted-foreground">{t("pages.projects.dropHere")}</li>;
}

export function ProjectGroup({ id, name, count, check, problem, onRename, onDelete, onGrab, onStep, children }: {
  id: string;
  name: string;
  count: number;
  check: CheckName;
  problem: string | null;
  onRename: (name: string) => void;
  onDelete: () => void;
  onGrab: (element: HTMLElement, event: PointerEvent) => void;
  /** One place up (-1) or down (1). */
  onStep: (by: -1 | 1) => void;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const place = useRef<HTMLElement>(null);
  const second = useSecondPress(onDelete);
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
    event.preventDefault();
    onStep(event.key === "ArrowUp" ? -1 : 1);
  };
  return (
    <section ref={place} aria-label={name} data-project-drop={id} className={PLACE}>
      <div className={HEAD}>
        <GroupName name={name} check={check} onSave={onRename} />
        <span className="text-small text-muted-foreground">{count || null}</span>
        <span className="flex-1" />
        <span role="status" className="text-small text-muted-foreground">{second.armed ? t("pages.projects.projectsStay") : null}</span>
        <SecondPressPill
          label={t("pages.projects.deleteGroup")}
          sure={t("pages.projects.sure")}
          second={second}
          className={cn("rounded-[9px] px-2.5 font-normal", ON_GROUP, second.armed ? "font-medium [@media(hover:hover)]:opacity-100" : "bg-transparent text-muted-foreground hover:bg-foreground/6")}
        />
        <button
          type="button"
          data-group-grip={id}
          aria-label={t("pages.projects.moveGroup", { name })}
          title={t("pages.projects.moveGroupHint")}
          onKeyDown={onKeyDown}
          onPointerDown={(event) => {
            if (event.button === 0 && place.current) onGrab(place.current, event);
          }}
          className={cn("grid h-[30px] w-[26px] cursor-grab touch-none place-items-center rounded-[9px] text-muted-foreground hover:bg-foreground/6", FOCUS, ON_GROUP)}
        >
          <GripVertical className="size-4" aria-hidden />
        </button>
      </div>
      <Folders problem={problem}>{children}</Folders>
    </section>
  );
}

/** A group being named; it becomes real with its name. */
export function NewGroup({ check, onSave, onGiveUp }: { check: CheckName; onSave: (name: string) => void; onGiveUp: () => void }) {
  return (
    <section className={PLACE}>
      <div className={HEAD}><GroupName name="" autoFocus check={check} onSave={onSave} onGiveUp={onGiveUp} /></div>
      <Folders problem={null}><EmptyGroup /></Folders>
    </section>
  );
}

/** Projects in no group. */
export function LooseProjects({ title, quiet, problem, children }: { title: string; quiet: boolean; problem: string | null; children: ReactNode }) {
  return (
    <section aria-label={title} data-setting-anchor="projects" data-project-drop="" className={PLACE}>
      <div className={HEAD}><h2 className={cn("text-base font-semibold", quiet && "text-muted-foreground")}>{title}</h2></div>
      <Folders problem={problem}>{children}</Folders>
    </section>
  );
}
