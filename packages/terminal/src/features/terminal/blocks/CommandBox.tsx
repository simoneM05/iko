import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";
import { useStore } from "zustand";
import { ipc } from "@thock/ipc";
import { Icon, Kbd } from "@thock/ui/kit/primitives";
import { commandHistory, suggestion } from "./history";
import type { TerminalSession } from "./session";
import { folderName } from "./title";

const FIELD = "col-start-1 row-start-1 min-w-0 py-[11px] font-code text-[13px] leading-[21px] [overflow-wrap:anywhere] whitespace-pre-wrap";

/**
 * Where commands are written: Enter runs, the arrows walk what was already run
 * here, Tab takes the grey suggestion. While a command runs the same box
 * writes to it; when that program hides what is typed the box becomes a
 * password field, whose text goes to the program and nowhere else.
 */
export function CommandBox({ session, autoFocus, onRun }: {
  session: TerminalSession;
  autoFocus: boolean;
  /** A command was sent, or a line to the running one. */
  onRun: () => void;
}) {
  const secret = useStore(session.store, (s) => s.secret);
  // The field changes under the user's hands: the keyboard stays in it.
  const first = useRef(autoFocus);
  useEffect(() => void (first.current = true), []);
  return (
    <div className="flex min-h-11 shrink-0 items-start gap-2.5 rounded-[13px] bg-(--k-glass-hover) px-3.5 focus-within:ring-1 focus-within:ring-ring/60">
      <Place session={session} />
      {secret
        ? <SecretField session={session} onSent={onRun} />
        : <CommandField session={session} autoFocus={first.current} onRun={onRun} />}
    </div>
  );
}

function focusIfFree(field: HTMLElement | null): void {
  const focused = document.activeElement;
  if (!focused || focused === document.body || focused.contains(field)) field?.focus();
}

function CommandField({ session, autoFocus, onRun }: { session: TerminalSession; autoFocus: boolean; onRun: () => void }) {
  const { t } = useTranslation();
  const field = useRef<HTMLTextAreaElement>(null);
  const draft = useStore(session.store, (s) => s.draft);
  const phase = useStore(session.store, (s) => s.phase);
  /** Place in the history while the arrows walk it, and what was being written. */
  const walk = useRef<{ at: number; kept: string } | null>(null);
  const running = phase === "running";
  const ghost = running ? "" : suggestion(session.workspacePath, draft);

  // Shown by a press or a shortcut: the keyboard is for this box.
  useEffect(() => {
    if (autoFocus) focusIfFree(field.current);
  }, [autoFocus]);

  const write = (text: string) => {
    walk.current = null;
    session.setDraft(text);
  };

  const step = (back: boolean) => {
    const list = commandHistory(session.workspacePath);
    const at = (walk.current?.at ?? list.length) + (back ? -1 : 1);
    if (at < 0 || (!walk.current && !back)) return;
    if (at >= list.length) {
      const kept = walk.current?.kept ?? "";
      write(kept);
      return;
    }
    walk.current = { at, kept: walk.current?.kept ?? draft };
    session.setDraft(list[at]);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    // The keys of an input method choose its characters.
    if (event.nativeEvent.isComposing) return;
    if (running) session.checkMode();
    const box = event.currentTarget;
    const plain = !event.shiftKey && !event.ctrlKey && !event.altKey && !event.metaKey;
    const control = event.ctrlKey && !event.shiftKey && !event.altKey && !event.metaKey;
    const key = event.key.toLowerCase();
    if (event.key === "Enter" && plain) {
      event.preventDefault();
      if (running) session.type(`${draft.replaceAll("\n", "\r")}\r`);
      else if (!session.run(draft)) return;
      write("");
      onRun();
    } else if (event.key === "Tab" && plain && ghost) {
      event.preventDefault();
      write(draft + ghost);
    } else if ((event.key === "ArrowUp" || event.key === "ArrowDown") && plain && !running) {
      const back = event.key === "ArrowUp";
      const edge = back ? !draft.slice(0, box.selectionStart).includes("\n") : !draft.slice(box.selectionEnd).includes("\n");
      if (!edge || box.selectionStart !== box.selectionEnd) return;
      event.preventDefault();
      step(back);
    } else if (control && key === "c") {
      // With something selected it copies, as everywhere.
      if (box.selectionStart !== box.selectionEnd || window.getSelection()?.toString()) return;
      event.preventDefault();
      if (running || phase === "submitted") session.type("\x03");
      write("");
    } else if (control && key === "d" && running) {
      event.preventDefault();
      session.type(`${draft}\x04`);
      write("");
    } else if (control && key === "l") {
      event.preventDefault();
      session.clear();
    }
  };

  const placeholder = t(`termPanel.placeholder.${phase === "submitted" ? "prompt" : phase}`);
  return (
    <>
      <div className="k-thin-scroll max-h-[180px] min-w-0 flex-1 overflow-y-auto">
        {/* The text under the field gives it its height and shows the suggestion. */}
        <div className="grid">
          <div aria-hidden className={`${FIELD} pointer-events-none text-muted-foreground`}>
            <span className="invisible">{draft}</span>
            <span data-ghost>{ghost}</span>
            {"\u200b"}
          </div>
          <textarea
            ref={field}
            rows={1}
            aria-label={t("termPanel.command")}
            autoCapitalize="off"
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            value={draft}
            placeholder={placeholder}
            onChange={(event) => write(event.target.value)}
            onKeyDown={onKeyDown}
            onFocus={() => session.checkMode()}
            className={`${FIELD} resize-none overflow-hidden bg-transparent text-foreground outline-none placeholder:font-sans placeholder:text-muted-foreground`}
          />
        </div>
      </div>
      {ghost && <Kbd className="mt-[13px]">Tab</Kbd>}
    </>
  );
}

/** Its text is never in the state of the app: the field itself is the only
 *  place that has it, until Enter. */
function SecretField({ session, onSent }: { session: TerminalSession; onSent: () => void }) {
  const { t } = useTranslation();
  const field = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    // What was typed before the program's word arrived is part of it.
    const { draft } = session.store.getState();
    if (field.current && draft) field.current.value = draft;
    session.setDraft("");
  }, [session]);
  useEffect(() => focusIfFree(field.current), []);
  return (
    <input
      ref={field}
      type="password"
      autoComplete="off"
      aria-label={t("termPanel.placeholder.secret")}
      placeholder={t("termPanel.placeholder.secret")}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return;
        const box = event.currentTarget;
        const control = event.ctrlKey && !event.shiftKey && !event.altKey && !event.metaKey;
        const key = event.key.toLowerCase();
        const end = event.key === "Enter" ? `${box.value}\r`
          : control && key === "c" ? "\x03"
          : control && key === "d" ? `${box.value}\x04`
          : null;
        if (end === null) return;
        event.preventDefault();
        box.value = "";
        session.type(end);
        onSent();
      }}
      className="h-11 min-w-0 flex-1 bg-transparent font-code text-[13px] outline-none placeholder:font-sans placeholder:text-muted-foreground"
    />
  );
}

/** The branch the next command runs on, or its folder outside a repository. */
function Place({ session }: { session: TerminalSession }) {
  const cwd = useStore(session.store, (s) => s.cwd);
  const busy = useStore(session.store, (s) => s.phase === "running" || s.phase === "submitted");
  const [branch, setBranch] = useState<{ cwd: string; name: string } | null>(null);
  // Read when shown and after every command: only those change it from here.
  const readFor = useRef<string | null>(null);
  useEffect(() => {
    if (busy && readFor.current === cwd) return;
    readFor.current = cwd;
    let current = true;
    void ipc.gitRepositorySummaries([cwd]).then(
      (found) => {
        if (current) setBranch(found[0]?.branch ? { cwd, name: found[0].branch } : null);
      },
      () => {
        if (current) setBranch(null);
      },
    );
    return () => {
      current = false;
    };
  }, [cwd, busy]);
  const name = branch?.cwd === cwd ? branch.name : null;
  return (
    <span title={cwd} className="mt-3 flex h-5 max-w-[40%] shrink-0 items-center gap-1.5 text-[12.5px] text-muted-foreground">
      <Icon name={name ? "branch" : "project"} size="inline" />
      <span className="truncate">{name ?? folderName(cwd)}</span>
    </span>
  );
}
