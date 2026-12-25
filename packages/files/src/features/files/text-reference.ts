import type { EditorState } from "@codemirror/state";

export interface FileLineRange {
  from: number;
  to: number;
}

export function isTextReferencePath(path: string): boolean {
  // Windows normalizes trailing spaces and dots in path segments.
  return !/[\\\u0000-\u001f]/.test(path) &&
    path.split("/").every((part) => part !== "" && !/^[. ]+$/.test(part));
}

/** The selected text and its lines; a selection that ends at the start of a
 *  line does not include that line. Null when nothing is selected. */
export function selectedLines(state: EditorState): (FileLineRange & { text: string }) | null {
  const { from, to, empty } = state.selection.main;
  if (empty) return null;
  return {
    from: state.doc.lineAt(from).number,
    to: state.doc.lineAt(to - 1).number,
    text: state.sliceDoc(from, to),
  };
}

export function parseTextReferenceLocation(line: string) {
  const match = /^\.\/(.+)#L([1-9]\d*)(?:-L([1-9]\d*))?$/.exec(line);
  if (!match) return null;
  const [, path, first, last = first] = match;
  if (!isTextReferencePath(path)) return null;
  const from = Number(first);
  const to = Number(last);
  if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || to < from) return null;
  return { path, from, to };
}
