import { useCallback, useEffect, useRef, useState } from "react";
import type { GitImageDiff } from "@thock/ipc";
import { errorText } from "@thock/ipc/errors";
import type { DiffSource } from "../diff-source";
import { IMAGE_FILE_RE } from "../DiffView";
import { colorRows } from "./color-rows";
import { rowOffsets } from "./diff-layout";
import { fileRows, openGap, type DiffRow } from "./diff-rows";

export type DiffContent =
  | { kind: "lines"; rows: DiffRow[]; offsets: number[]; /** Longest line, in characters. */ width: number }
  | { kind: "images"; sides: GitImageDiff }
  | { kind: "error"; message: string };

/** Files kept at once, and read at once. */
const MAX_KEPT = 24;
const MAX_READING = 6;
const TAB = 8;

function linesContent(rows: DiffRow[]): DiffContent {
  let width = 0;
  for (const row of rows) {
    if (row.kind !== "line") continue;
    const tabs = row.line.text.split("\t").length - 1;
    width = Math.max(width, row.line.text.length + tabs * (TAB - 1));
  }
  return { kind: "lines", rows, offsets: rowOffsets(rows), width };
}

interface Kept {
  key: string;
  /** State of the repository it was read in. */
  epoch: unknown;
  /** What was read, to tell a second reading that says the same. */
  raw: string;
  content: DiffContent;
}

/**
 * The contents of the files in `wanted` (the ones near the screen), a few at a
 * time, and of some seen before. When `epoch` changes they are read again, and
 * the old ones stay until then; an answer for a file that changed meanwhile is
 * dropped.
 */
export function useDiffContents(wanted: DiffSource[], epoch: unknown) {
  const [kept, setKept] = useState<ReadonlyMap<string, Kept>>(new Map());
  const reading = useRef(new Map<string, symbol>());
  const latest = useRef(wanted);
  latest.current = wanted;
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const wantedKeys = wanted.map((source) => source.key).join("\n");
  // Started here again after each answer: `kept` changes, and there is room.
  useEffect(() => {
    for (const source of latest.current) {
      if (reading.current.size >= MAX_READING) break;
      const { path, key } = source;
      const have = kept.get(path);
      if (reading.current.has(path) || (have?.key === key && have.epoch === epoch)) continue;
      const mine = Symbol(path);
      reading.current.set(path, mine);
      const settle = (raw: string, content: () => DiffContent) => {
        reading.current.delete(path);
        if (!alive.current) return;
        setKept((prev) => {
          const next = new Map(prev);
          const old = next.get(path);
          // Last in the map = last used.
          next.delete(path);
          const now = latest.current.find((other) => other.path === path);
          if (now && now.key !== key) {
            // Its answer is about a file that is not like that any more.
            if (old) next.set(path, old);
            return next;
          }
          next.set(path, { key, epoch, raw, content: old && old.raw === raw ? old.content : content() });
          const needed = new Set(latest.current.map((other) => other.path));
          for (const other of next.keys()) {
            if (next.size <= MAX_KEPT) break;
            if (!needed.has(other)) next.delete(other);
          }
          return next;
        });
      };
      const read = IMAGE_FILE_RE.test(path)
        ? source.images().then((sides) => settle(`${sides.old}\n${sides.new}`, () => ({ kind: "images", sides })))
        : source.patches().then(async (patches) => {
            const raw = patches.join("\0");
            const rows = have?.raw === raw ? [] : await colorRows(path, fileRows(patches));
            settle(raw, () => linesContent(rows));
          });
      read.catch((err: unknown) => settle(`error:${errorText(err)}`, () => ({ kind: "error", message: errorText(err) })));
    }
  }, [wantedKeys, epoch, kept]);

  /** Reads the lines a gap leaves out and puts them in its place. */
  const expand = useCallback(async (source: DiffSource, gap: DiffRow) => {
    if (gap.kind !== "gap") return;
    const whole = await source.patches(true).then((patches) => patches[gap.patch] ?? "", () => "");
    // The lines to put there, alone, or the gap that stays closed.
    const lines = await colorRows(source.path, openGap([gap], 0, whole));
    if (!alive.current) return;
    setKept((prev) => {
      const have = prev.get(source.path);
      if (have?.content.kind !== "lines") return prev;
      const at = have.content.rows.indexOf(gap);
      return at < 0 ? prev : new Map(prev).set(source.path, { ...have, content: linesContent(have.content.rows.flatMap((row, i) => (i === at ? lines : [row]))) });
    });
  }, []);

  return { contents: kept, expand };
}
