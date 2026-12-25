export interface AnnotatedLine {
  text: string;
  oldNo: number | null;
  newNo: number | null;
  /** Changed span of a paired removed/added line, as [start, end) indices
   *  into `text`; drawn in the stronger word shade. */
  word?: [number, number];
  /** Syntax colours, in order: [start, end) into `text` and a class. */
  colors?: [number, number, string][];
}

/** The hunks alone: what comes before them only names the file. */
export function hunksOf(diff: string): string[] {
  const lines = diff.replace(/\n$/, "").split("\n");
  const start = lines.findIndex((line) => line.startsWith("@@"));
  return start < 0 ? [] : lines.slice(start);
}

/** Assign old/new line numbers from @@ hunk headers (unified diff). */
export function annotateDiff(lines: string[]): AnnotatedLine[] {
  let oldLine = 0;
  let newLine = 0;
  let inHunk = false;
  return lines.map((text) => {
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(text);
    if (hunk) {
      oldLine = Number(hunk[1]);
      newLine = Number(hunk[2]);
      inHunk = true;
      return { text, oldNo: null, newNo: null };
    }
    if (text.startsWith("diff --git")) inHunk = false;
    if (!inHunk) return { text, oldNo: null, newNo: null };
    if (text.startsWith("+")) return { text, oldNo: null, newNo: newLine++ };
    if (text.startsWith("-")) return { text, oldNo: oldLine++, newNo: null };
    return { text, oldNo: oldLine++, newNo: newLine++ };
  });
}

/**
 * Word-level emphasis for edited lines: a run of removed lines followed by a
 * run of added lines of the same length is read as line-for-line edits, and
 * each pair gets the part between their common prefix and suffix marked.
 * Lines with nothing in common keep the plain line shade only.
 */
export function markChangedWords(lines: AnnotatedLine[]): AnnotatedLine[] {
  let i = 0;
  while (i < lines.length) {
    if (lineKind(lines[i]) !== "del") {
      i++;
      continue;
    }
    let delEnd = i;
    while (delEnd < lines.length && lineKind(lines[delEnd]) === "del") delEnd++;
    let addEnd = delEnd;
    while (addEnd < lines.length && lineKind(lines[addEnd]) === "add") addEnd++;
    if (delEnd - i === addEnd - delEnd) {
      for (let k = 0; k < delEnd - i; k++) pairWords(lines[i + k], lines[delEnd + k]);
    }
    i = Math.max(addEnd, i + 1);
  }
  return lines;
}

function pairWords(removed: AnnotatedLine, added: AnnotatedLine) {
  // Index 0 is the +/- marker; compare the content after it.
  const a = removed.text;
  const b = added.text;
  const limit = Math.min(a.length, b.length) - 1;
  let prefix = 0;
  while (prefix < limit && a[1 + prefix] === b[1 + prefix]) prefix++;
  let suffix = 0;
  while (
    suffix < limit - prefix &&
    a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
  ) {
    suffix++;
  }
  // Nothing shared: the whole line changed, the line shade says it already.
  if (prefix === 0 && suffix === 0) return;
  const removedSpan: [number, number] = [1 + prefix, a.length - suffix];
  const addedSpan: [number, number] = [1 + prefix, b.length - suffix];
  if (removedSpan[0] < removedSpan[1]) removed.word = removedSpan;
  if (addedSpan[0] < addedSpan[1]) added.word = addedSpan;
}

/** Classify a unified-diff line; `+++`/`---` file headers are not add/del. */
export function diffLineKind(text: string): "add" | "del" | "hunk" | null {
  if (text.startsWith("+") && !text.startsWith("+++")) return "add";
  if (text.startsWith("-") && !text.startsWith("---")) return "del";
  if (text.startsWith("@@")) return "hunk";
  return null;
}

/** The same for a line with its numbers: they tell a removed `-- comment`
 *  from a file header. */
export function lineKind(line: AnnotatedLine): "add" | "del" | "hunk" | null {
  if (line.oldNo === null && line.newNo !== null) return "add";
  if (line.newNo === null && line.oldNo !== null) return "del";
  return line.oldNo === null ? diffLineKind(line.text) : null;
}
