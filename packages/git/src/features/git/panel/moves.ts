import { useEffect, useRef, useState, type RefObject } from "react";
import { create } from "zustand";
import type { Step } from "./next-step";

/** What Git is doing with a branch right now. */
export type Doing = "push" | "pull" | "commit" | "checkOut" | "deleteBranch";

/** The same for a branch here and the one of the same name on the remote: one
 *  that is checked out is the one that was there. */
export const branchKey = (home: string, name: string) => `${home} ${name.replace(/^origin\//, "")}`;

/** Branches with a command under way, wherever it was pressed. */
export const useDoing = create<Record<string, Doing>>(() => ({}));
export function setDoing(key: string, doing?: Doing) {
  const { [key]: _, ...others } = useDoing.getState();
  useDoing.setState(doing ? { ...others, [key]: doing } : others, true);
}
export async function during<T>(key: string, doing: Doing, action: () => Promise<T>): Promise<T> {
  setDoing(key, doing);
  try {
    return await action();
  } finally {
    setDoing(key);
  }
}

/** How long a branch that changed group stays pointed out, and the time the
 *  projects take to be read, when nothing has really moved. */
const POINTED = 3200;
const SETTLE = 1200;

interface Place { key: string; step: Step }
const NOBODY: ReadonlySet<string> = new Set();

/** The branches that have just gone to another group. Known in the same
 *  render, so that the one that goes away can still be shown arriving. */
export function useLanded(listed: readonly Place[], projects: number) {
  const [settled, setSettled] = useState(false);
  const [seen, setSeen] = useState(listed);
  const [landed, setLanded] = useState(NOBODY);
  if (seen !== listed) {
    setSeen(listed);
    const was = new Map(seen.map((one) => [one.key, one.step]));
    const moved = settled ? listed.filter((one) => was.has(one.key) && was.get(one.key) !== one.step) : [];
    if (moved.length > 0) setLanded(new Set([...landed, ...moved.map((one) => one.key)]));
  }
  useEffect(() => {
    setSettled(false);
    const timer = setTimeout(() => setSettled(true), SETTLE);
    return () => clearTimeout(timer);
  }, [projects]);
  useEffect(() => {
    if (landed.size === 0) return;
    const timer = setTimeout(() => setLanded(NOBODY), POINTED);
    return () => clearTimeout(timer);
  }, [landed]);
  return { settled, landed };
}

/** Brings into view where a branch has gone. */
export function useFollow(list: RefObject<HTMLElement>, landed: ReadonlySet<string>) {
  const before = useRef(landed);
  useEffect(() => {
    const last = [...landed].filter((key) => !before.current.has(key)).pop();
    before.current = landed;
    const scroller = list.current?.closest<HTMLElement>("[data-git-scroll]");
    const row = last === undefined ? undefined : [...(list.current?.querySelectorAll<HTMLElement>("[data-branch]") ?? [])].find((each) => each.dataset.branch?.split("\n").includes(last));
    if (!scroller || !row) return;
    // Not its rectangle: it is still where it comes from, on its way.
    let top = 0;
    for (let at: HTMLElement | null = row; at && at !== scroller; at = at.offsetParent as HTMLElement | null) top += at.offsetTop;
    if (top >= scroller.scrollTop + 32 && top + row.offsetHeight <= scroller.scrollTop + scroller.clientHeight - 8) return;
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    scroller.scrollTo({ top: top - (scroller.clientHeight - row.offsetHeight) / 2, behavior: calm ? "auto" : "smooth" });
  }, [list, landed]);
}
