import type { ColorSpan } from "@thock/files/features/files/code-colors";
import type { AnnotatedLine } from "../diff-lines";
import type { DiffRow } from "./diff-rows";

/** Gives the lines of a file their colours. Each piece of the file is read on
 *  its own, once as it was and once as it is now. */
export async function colorRows(path: string, rows: DiffRow[]): Promise<DiffRow[]> {
  // Loaded with the first diff: the languages are heavy, and the app starts without them.
  const color = await import("@thock/files/features/files/code-colors").then(
    ({ colorsFor }) => colorsFor(path),
    // The diff is worth reading without colours too.
    (error: unknown) => (console.error("[git] colours of the diff", error), null),
  );
  if (!color) return rows;
  const found = new Map<AnnotatedLine, ColorSpan[]>();
  let piece: AnnotatedLine[] = [];
  const read = (side: "oldNo" | "newNo") => {
    const lines = piece.filter((line) => line[side] !== null);
    if (lines.length === 0) return;
    // Without the first character: it is the diff's, not the file's.
    color(lines.map((line) => line.text.slice(1)).join("\n")).forEach((spans, i) => {
      if (spans.length > 0) found.set(lines[i], spans.map(([from, to, name]) => [from + 1, to + 1, name]));
    });
  };
  const close = () => {
    read("oldNo");
    read("newNo");
    piece = [];
  };
  for (const row of rows) {
    if (row.kind === "line") piece.push(row.line);
    else close();
  }
  close();
  return rows.map((row) => {
    const colors = row.kind === "line" ? found.get(row.line) : undefined;
    return row.kind === "line" && colors ? { ...row, line: { ...row.line, colors } } : row;
  });
}
