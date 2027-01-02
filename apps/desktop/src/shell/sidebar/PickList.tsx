import { motion } from "motion/react";
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Item, ItemTitle } from "@thock/ui/kit/item";
import type { IconName } from "@thock/ui/kit/icons";
import { kBase, kSlow } from "@thock/ui/kit/motion";
import { Icon, Kbd, kx } from "@thock/ui/kit/primitives";

export interface PickRow {
  id: string;
  label: string;
  title?: string;
  /** Said at the end of the row, quietly. */
  hint?: string;
  /** A second line under the name: the row is taller and has no icon. */
  detail?: string;
  /** A small mark after the name, and what it says. */
  sign?: { icon: IconName; label: string };
  /** What picking does, said in place of the hint on the row with the highlight. */
  does?: string;
  /** Its own icon, always there. */
  icon?: IconName;
  /** A name over this row: a new group starts. */
  group?: string;
  /** Stands apart from the rows before it. */
  apart?: boolean;
  act: () => void;
}

/**
 * Rows to pick one from, with the arrows, Enter or a click. One highlight
 * slides to the row it goes to and brings the icon of what picking does.
 */
export function PickList({ rows, name, label, mark, start = 0, field, empty, reading, fill, children }: {
  rows: readonly PickRow[];
  /** Unique on the page. */
  name: string;
  label: string;
  /** The icon that goes with the highlight, on the rows without their own. */
  mark: IconName;
  /** The row chosen at first. */
  start?: number;
  field?: { label: string; value: string; onChange: (value: string) => void };
  /** Said after the rows: nothing found, still reading. */
  empty?: string;
  /** Said while the rows are on their way: their shapes hold the place. */
  reading?: string;
  /** As high as the place it is in. */
  fill?: boolean;
  children?: ReactNode;
}) {
  const list = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [wanted, setActive] = useState(start);
  const active = Math.min(wanted, rows.length - 1);
  // The arrows and Enter work at once.
  useEffect(() => (input.current ?? list.current)?.focus({ preventScroll: true }), []);
  useEffect(() => {
    list.current?.querySelectorAll("[role=option]")[active]?.scrollIntoView?.({ block: "nearest" });
  }, [active]);
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "ArrowDown") setActive(Math.min(active + 1, rows.length - 1));
    else if (event.key === "ArrowUp") setActive(Math.max(active - 1, 0));
    else if (event.key === "Enter" && (event.target === input.current || event.target === list.current)) rows[active]?.act();
    else return;
    event.preventDefault();
  };
  const at = active >= 0 ? `${name}-${active}` : undefined;
  return (
    <div onKeyDown={onKeyDown} className={fill ? "flex min-h-0 flex-1 flex-col" : "px-1 pb-1"}>
      {field && (
        <div className={kx("flex shrink-0 items-center bg-fg-1/[0.05]", fill ? "mb-2 h-12 gap-2.5 rounded-xl px-3.5" : "mb-1 h-9 gap-2 rounded-[10px] px-1")}>
          <Icon name="search" className={kx("shrink-0 text-panel-dim", fill ? "size-4" : "size-[13px]")} />
          <input
            ref={input}
            aria-label={field.label}
            placeholder={field.label}
            aria-controls={name}
            aria-activedescendant={at}
            value={field.value}
            autoComplete="off"
            spellCheck={false}
            onChange={(event) => {
              field.onChange(event.target.value);
              setActive(0);
            }}
            className={kx("h-full w-full min-w-0 bg-transparent text-fg-1 outline-none placeholder:text-panel-dim", fill ? "text-read" : "text-ui")}
          />
        </div>
      )}
      <div ref={list} id={name} role="listbox" tabIndex={-1} aria-label={label} aria-activedescendant={at} className={kx("k-thin-scroll overflow-y-auto outline-none", fill ? "min-h-0 flex-1 pb-4 [mask-image:linear-gradient(to_top,transparent,#000_20px)]" : "max-h-[50vh]")}>
        {rows.map((row, index) => {
          const on = index === active;
          return (
            <motion.div key={row.id} initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} transition={{ ...kSlow, delay: Math.min(index, 6) * 0.03 }} className={row.apart ? "mt-1.5" : undefined}>
              {row.group && <p role="presentation" className="flex h-7 items-end pb-1 pl-[25px] text-[length:var(--k-text-row)] text-panel-dim">{row.group}</p>}
              <Item id={`${name}-${index}`} role="option" tabIndex={-1} aria-selected={on} tone="own" title={row.title} onMouseMove={() => setActive(index)} onClick={row.act} className={kx(row.detail === undefined ? "pl-1" : "h-[54px]! px-3.5!", on ? "text-fg-1" : "text-fg-3")}>
                {on && <motion.span aria-hidden layoutId={`${name}-at`} transition={kBase} className="absolute inset-0 rounded-[10px] bg-fg-1/[0.09]" />}
                {row.detail === undefined && <span aria-hidden className="relative flex size-[13px] shrink-0">
                  {row.icon ? <Icon name={row.icon} className="size-[13px]" /> : on && (
                    <motion.span layoutId={`${name}-mark`} transition={kBase} className="flex"><Icon name={mark} className="size-[13px] text-fg-3" /></motion.span>
                  )}
                </span>}
                {row.detail === undefined ? <ItemTitle className="relative">{row.label}</ItemTitle> : (
                  <span className="relative flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="flex min-w-0 items-center gap-1.5 text-fg-1">
                      <span data-row-label className="truncate font-medium">{row.label}</span>
                      {row.sign && <span role="img" aria-label={row.sign.label} title={row.sign.label} className="flex shrink-0"><Icon name={row.sign.icon} className="size-[11px] text-panel-dim" /></span>}
                    </span>
                    <span className="truncate text-small text-panel-dim">{row.detail}</span>
                  </span>
                )}
                {on && row.does ? (
                  <motion.span initial={{ opacity: 0, x: 6 }} animate={{ opacity: 1, x: 0 }} transition={kBase} className="relative flex shrink-0 items-center gap-1.5 text-ui text-fg-1"><Icon name={mark} className="size-[13px]" />{row.does}</motion.span>
                ) : row.hint && <span className="relative max-w-[45%] shrink-0 truncate text-[length:var(--k-text-row)] text-panel-dim">{row.hint}</span>}
                {on && <Kbd className="k-hint relative">↵</Kbd>}
              </Item>
            </motion.div>
          );
        })}
        {reading && (
          <div role="status" aria-label={reading} className="animate-pulse">
            {["w-32", "w-24", "w-40", "w-28"].map((width) => (
              <div key={width} className="flex h-[54px] flex-col justify-center gap-2 px-3.5">
                <span className={kx("h-2.5 rounded-full bg-fg-1/10", width)} />
                <span className="h-2 w-56 rounded-full bg-fg-1/[0.05]" />
              </div>
            ))}
          </div>
        )}
        {empty && <p role="status" className={kx("py-2 pr-2 text-ui text-panel-dim", fill ? "pl-3.5" : "pl-[25px]")}>{empty}</p>}
      </div>
      {children}
    </div>
  );
}
