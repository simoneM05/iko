import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import { useStore } from "zustand";
import { kx } from "@thock/ui/kit/primitives";
import { isPathUnder } from "@thock/files/features/files/file-link-resolution";
import { SelectionBar, useDomSelection } from "@thock/workbench/components/application/selection-bar";
import { TerminalContextMenu, type TerminalMenuState } from "../TerminalContextMenu";
import { TerminalView } from "../TerminalView";
import { paletteVars } from "./colors";
import { CommandBlockRow } from "./CommandBlockRow";
import { CommandBox } from "./CommandBox";
import { terminalSession, type TerminalSession } from "./session";

/** Changes slower than this reach the shell one by one; a drag, once. */
const RESIZE_MS = 150;

/**
 * One terminal: its commands as blocks and the box to write the next one, or
 * the plain terminal while what runs in it cannot be a block (session.ts).
 * Mounted only while on screen: everything it shows lives in the session.
 * Callers give it `key={id}`.
 */
export function TerminalBlocks({ id, workspacePath, place, autoFocus = true }: {
  id: string;
  workspacePath: string;
  /** In the glass it is as tall as its content; in a tab it fills it. */
  place: "glass" | "tab";
  autoFocus?: boolean;
}) {
  const { t } = useTranslation();
  const [session] = useState(() => terminalSession(id, workspacePath));
  const classic = useStore(session.store, (s) => s.classic);
  const integrated = useStore(session.store, (s) => s.integrated);
  const error = useStore(session.store, (s) => s.error);
  const phase = useStore(session.store, (s) => s.phase);
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => session.attach(), [session]);
  // The keyboard comes here first, then goes to the box or to the plain
  // terminal, whichever is ready: neither takes it from another field.
  useLayoutEffect(() => {
    if (autoFocus) host.current?.focus({ preventScroll: true });
  }, []);
  return (
    <div ref={host} tabIndex={-1} data-terminal={id} className={kx("flex min-h-0 flex-col outline-none", place === "tab" && "flex-1")}>
      {error && (
        <p role="alert" className="mx-3 mb-1 rounded-[10px] bg-error/10 px-3 py-1.5 text-[13px] break-words text-error">
          {phase === "ended" ? t("terminal.failed", { message: error }) : error}
        </p>
      )}
      {classic ? (
        <div className={kx("mx-2 mb-2 flex min-h-0 overflow-hidden rounded-[13px]", place === "tab" ? "flex-1" : "h-[560px] shrink")}>
          <TerminalView id={id} cwd={workspacePath} replies={integrated === false} autoFocus />
        </div>
      ) : (
        <BlockList session={session} place={place} autoFocus={autoFocus} />
      )}
    </div>
  );
}

function BlockList({ session, place, autoFocus }: { session: TerminalSession; place: "glass" | "tab"; autoFocus: boolean }) {
  const { t } = useTranslation();
  const blocks = useStore(session.store, (s) => s.blocks);
  const dropped = useStore(session.store, (s) => s.dropped);
  const canRun = useStore(session.store, (s) => s.phase === "prompt" || s.phase === "ended");
  const cwd = useStore(session.store, (s) => s.cwd);
  const list = useRef<HTMLDivElement>(null);
  const probe = useRef<HTMLDivElement>(null);
  /** The end is in view and stays there while output comes. */
  const atEnd = useRef(true);
  const [menu, setMenu] = useState<TerminalMenuState | null>(null);
  const { selected, clear } = useDomSelection(list);
  const colors = usePalette();
  useColumns(probe, session);

  useLayoutEffect(() => {
    const el = list.current;
    if (el && atEnd.current && !selected) el.scrollTop = el.scrollHeight;
  }, [blocks, selected]);

  const toEnd = useCallback(() => void (atEnd.current = true), []);
  const run = useCallback((command: string) => {
    atEnd.current = true;
    session.run(command);
  }, [session]);
  const stop = useCallback(() => session.stop(), [session]);
  const toggle = useCallback((id: number, open: boolean) => {
    // What was just opened stays under the pointer.
    atEnd.current = false;
    session.toggle(id, open);
  }, [session]);

  const lines = selected ? selected.text.trim().split("\n").length : 0;
  const column = place === "tab" && "mx-auto w-full max-w-[860px]";
  return (
    <>
      <div
        ref={list}
        role="log"
        aria-live="off"
        aria-label={t("termPanel.commands")}
        style={colors}
        onScroll={(event) => {
          const el = event.currentTarget;
          atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
        }}
        onContextMenu={(event) => {
          const text = window.getSelection()?.toString() ?? "";
          if (!text.trim()) return;
          event.preventDefault();
          clear();
          setMenu({ x: event.clientX, y: event.clientY, text });
        }}
        className={kx("k-thin-scroll min-h-0 overflow-y-auto px-2", place === "tab" && "flex-1 pt-2")}
      >
        <div className={kx("flex flex-col gap-1", column)}>
          {/* As wide as an output: how many characters fit in a line. */}
          <div aria-hidden className="h-0 overflow-hidden pr-3 pl-[30px] font-code text-[13px]">
            <div ref={probe} className="relative">
              <span className="absolute whitespace-pre">{"0".repeat(100)}</span>
            </div>
          </div>
          {dropped > 0 && <p className="px-3 text-[12.5px] text-muted-foreground">{t("termPanel.dropped", { count: dropped })}</p>}
          {blocks.map((block) => (
            <CommandBlockRow key={block.id} block={block} canRun={canRun} onRun={run} onStop={stop} onToggle={toggle} />
          ))}
        </div>
      </div>
      <div className={kx("shrink-0 p-2", column)}>
        <CommandBox session={session} autoFocus={autoFocus} onRun={toEnd} />
      </div>
      <SelectionBar
        at={selected?.box ?? null}
        item={() => selected && { kind: "text", name: t("termPanel.selection", { count: lines }), text: selected.text }}
        text={() => selected?.text ?? ""}
        onDone={clear}
      />
      {/* Paths are looked up inside the project only (see the menu). */}
      {menu && <TerminalContextMenu menu={menu} cwd={isPathUnder(cwd, session.workspacePath) ? cwd : session.workspacePath} onClose={() => setMenu(null)} />}
    </>
  );
}

/** Tells the shell how many columns fit, so programs wrap and draw their bars
 *  by the width on screen. */
function useColumns(probe: RefObject<HTMLDivElement>, session: TerminalSession): void {
  useEffect(() => {
    const el = probe.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const measure = () => {
      const cell = (el.firstElementChild?.getBoundingClientRect().width ?? 0) / 100;
      if (cell > 0 && el.clientWidth > 0) session.resize(Math.max(20, Math.floor(el.clientWidth / cell)));
    };
    measure();
    const observer = new ResizeObserver(() => {
      clearTimeout(timer);
      timer = setTimeout(measure, RESIZE_MS);
    });
    observer.observe(el);
    // The code font arriving, or changed in the settings, changes the cells only.
    if (el.firstElementChild) observer.observe(el.firstElementChild);
    return () => {
      clearTimeout(timer);
      observer.disconnect();
    };
  }, [probe, session]);
}

function usePalette() {
  const [vars, setVars] = useState(paletteVars);
  useEffect(() => {
    const observer = new MutationObserver(() => setVars(paletteVars()));
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "data-thock-theme"] });
    return () => observer.disconnect();
  }, []);
  return vars;
}
