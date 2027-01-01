import { useEffect, useRef } from "react";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { EditorState } from "@codemirror/state";
import { EditorView, keymap, placeholder } from "@codemirror/view";
import { liveMarkdown } from "../../../shell/views/tracker/live-markdown";

/** Text on the sheet, not a box in it. Before `liveMarkdown`, so it wins. */
const look = EditorView.theme({
  "&": { height: "auto" },
  ".cm-scroller": { fontSize: "16px", lineHeight: "26px" },
  ".cm-content": { padding: "0", minHeight: "200px" },
  ".cm-line": { padding: "0" },
  ".cm-placeholder": { color: "var(--k-panel-dim)" },
});

/** The notes of a task: Markdown that shows its result while it is written. */
export default function NotesField(props: {
  value: string;
  label: string;
  onChange: (value: string) => void;
  onBlur: () => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const editor = useRef<EditorView | null>(null);
  /** The change being applied is not the user's. */
  const fromOutside = useRef(false);
  // The editor lives as long as the field; it calls the latest handlers.
  const latest = useRef(props);
  useEffect(() => {
    latest.current = props;
  });

  useEffect(() => {
    const { value, label } = latest.current;
    const view = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: value,
        extensions: [
          look,
          history(),
          markdown({ base: markdownLanguage }),
          keymap.of([...defaultKeymap, ...historyKeymap]),
          EditorView.lineWrapping,
          EditorView.contentAttributes.of({ "aria-label": label, "aria-multiline": "true", spellcheck: "true" }),
          placeholder(label),
          EditorView.domEventHandlers({ blur: () => latest.current.onBlur() }),
          EditorView.updateListener.of((u) => {
            if (u.docChanged && !fromOutside.current) latest.current.onChange(u.state.doc.toString());
          }),
          liveMarkdown,
        ],
      }),
    });
    editor.current = view;
    return () => {
      editor.current = null;
      view.destroy();
    };
  }, []);

  useEffect(() => {
    const view = editor.current;
    if (view && view.state.doc.toString() !== props.value) {
      fromOutside.current = true;
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: props.value } });
      fromOutside.current = false;
    }
  }, [props.value]);

  return <div ref={host} className="cursor-text" />;
}
