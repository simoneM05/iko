import { syntaxTree } from "@codemirror/language";
import { type EditorState, type Extension, type Range } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, WidgetType, type DecorationSet, type ViewUpdate } from "@codemirror/view";
import { toggleTask } from "./markdown-edit";

/**
 * Markdown that looks like its result while it is written. The text stays
 * plain Markdown: styles are drawn over it, and the marks (`**`, `#`, `[ ]`)
 * are hidden except where the cursor is, so they can still be edited.
 */

class Bullet extends WidgetType {
  eq() {
    return true;
  }
  toDOM() {
    const dot = document.createElement("span");
    dot.className = "md-bullet";
    dot.textContent = "•";
    return dot;
  }
}

class Box extends WidgetType {
  constructor(readonly checked: boolean) {
    super();
  }
  eq(other: Box) {
    return other.checked === this.checked;
  }
  toDOM(view: EditorView) {
    const box = document.createElement("input");
    box.type = "checkbox";
    box.checked = this.checked;
    box.tabIndex = -1;
    box.className = "md-box";
    // Keeps the cursor where it was: moving it here would show the marks.
    box.addEventListener("mousedown", (e) => e.preventDefault());
    box.addEventListener("click", (e) => {
      e.preventDefault();
      const line = view.state.doc.lineAt(view.posAtDOM(box));
      const next = toggleTask(line.text, 0);
      if (next !== null) view.dispatch({ changes: { from: line.from, to: line.to, insert: next }, userEvent: "input" });
    });
    return box;
  }
  ignoreEvent() {
    return true;
  }
}

const HIDDEN = Decoration.replace({});
const BULLET = Decoration.replace({ widget: new Bullet() });
const STYLE: Record<string, Decoration> = Object.fromEntries(
  Object.entries({ StrongEmphasis: "md-strong", Emphasis: "md-em", Strikethrough: "md-strike", InlineCode: "md-code", Link: "md-link" }).map(([node, name]) => [
    node,
    Decoration.mark({ class: name }),
  ]),
);
const LINE: Record<string, Decoration> = Object.fromEntries(
  Object.entries({ ATXHeading1: "md-h1", ATXHeading2: "md-h2", ATXHeading3: "md-h3", ATXHeading4: "md-h3", ATXHeading5: "md-h3", ATXHeading6: "md-h3", FencedCode: "md-pre", Blockquote: "md-quote" }).map(
    ([node, name]) => [node, Decoration.line({ class: name })],
  ),
);
/** Marks of the styles above: shown while the cursor touches what they wrap. */
const MARKS = new Set(["EmphasisMark", "StrikethroughMark", "CodeMark", "LinkMark", "URL", "LinkTitle"]);

/** What to draw over the text. `focused` off: nothing is being edited, so no
 *  mark shows. */
export function liveDecorations(state: EditorState, focused: boolean, ranges: readonly { from: number; to: number }[]): DecorationSet {
  const found: Range<Decoration>[] = [];
  const { doc, selection } = state;
  const touched = (from: number, to: number) => focused && selection.ranges.some((r) => r.from <= to && r.to >= from);
  const lineTouched = (at: number) => {
    const line = doc.lineAt(at);
    return touched(line.from, line.to);
  };
  /** A mark and the space after it. */
  const withSpace = (to: number) => (doc.sliceString(to, to + 1) === " " ? to + 1 : to);

  for (const { from, to } of ranges) {
    syntaxTree(state).iterate({
      from,
      to,
      enter: (node) => {
        const { name } = node;
        if (LINE[name]) {
          const last = doc.lineAt(node.to).number;
          for (let n = doc.lineAt(node.from).number; n <= last; n++) found.push(LINE[name].range(doc.line(n).from));
        }
        if (STYLE[name] && node.to > node.from) found.push(STYLE[name].range(node.from, node.to));
        if (name === "HeaderMark" && !lineTouched(node.from)) found.push(HIDDEN.range(node.from, withSpace(node.to)));
        else if (name === "QuoteMark" && !lineTouched(node.from)) found.push(HIDDEN.range(node.from, withSpace(node.to)));
        else if (name === "ListMark" && node.node.parent?.parent?.name === "BulletList" && !lineTouched(node.from)) {
          const isTask = node.node.parent.getChild("Task");
          found.push(isTask ? HIDDEN.range(node.from, withSpace(node.to)) : BULLET.range(node.from, node.to));
        } else if (name === "TaskMarker" && !lineTouched(node.from)) {
          const checked = /x/i.test(doc.sliceString(node.from, node.to));
          found.push(Decoration.replace({ widget: new Box(checked) }).range(node.from, node.to));
        } else if (MARKS.has(name)) {
          const whole = node.node.parent;
          // A bare address, or the fence of a code block, is content.
          if (whole && STYLE[whole.name] && !touched(whole.from, whole.to)) found.push(HIDDEN.range(node.from, node.to));
        }
      },
    });
  }
  return Decoration.set(found, true);
}

const plugin = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = liveDecorations(view.state, view.hasFocus, view.visibleRanges);
    }
    update(u: ViewUpdate) {
      if (u.docChanged || u.selectionSet || u.viewportChanged || u.focusChanged || syntaxTree(u.startState) !== syntaxTree(u.state)) {
        this.decorations = liveDecorations(u.state, u.view.hasFocus, u.view.visibleRanges);
      }
    }
  },
  { decorations: (p) => p.decorations },
);

/** Same sizes as `IssueMarkdown`, which shows the text once saved. */
const look = EditorView.theme({
  "&": { color: "var(--foreground)", backgroundColor: "transparent", height: "100%" },
  "&.cm-focused": { outline: "none" },
  ".cm-scroller": { fontFamily: "var(--font-ui, var(--k-font-ui)) !important", fontSize: "14px", lineHeight: "24px", overflow: "auto" },
  ".cm-content": { padding: "8px 0", caretColor: "var(--foreground)" },
  ".cm-line": { padding: "0 12px" },
  ".cm-placeholder": { color: "var(--muted-foreground)" },
  ".md-strong": { fontWeight: "600" },
  ".md-em": { fontStyle: "italic" },
  ".md-strike": { textDecoration: "line-through" },
  ".md-code": { fontFamily: "var(--font-mono)", fontSize: "13px", backgroundColor: "var(--muted)", borderRadius: "4px", padding: "1px 4px" },
  ".md-link": { fontWeight: "500", textDecoration: "underline", textUnderlineOffset: "4px" },
  ".md-h1": { fontSize: "18px", fontWeight: "600" },
  ".md-h2": { fontSize: "16px", fontWeight: "600" },
  ".md-h3": { fontWeight: "600" },
  ".md-pre": { fontFamily: "var(--font-mono)", fontSize: "13px", backgroundColor: "var(--muted)" },
  ".md-quote": { color: "var(--muted-foreground)", boxShadow: "inset 2px 0 0 var(--border)" },
  ".md-bullet": { display: "inline-block", width: "12px", fontSize: "18px", lineHeight: "1", verticalAlign: "-1px" },
  ".md-box": { width: "15px", height: "15px", margin: "0 6px 0 0", verticalAlign: "-2px", accentColor: "var(--primary)", cursor: "pointer" },
});

export const liveMarkdown: Extension = [plugin, look];
