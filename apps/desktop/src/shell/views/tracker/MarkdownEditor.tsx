import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { EditorState, Prec } from "@codemirror/state";
import { EditorView, keymap, placeholder } from "@codemirror/view";
import type { IconType } from "@thock/ui/icons/icon";
import Bold from "@thock/ui/icons/bold";
import Code from "@thock/ui/icons/code";
import Heading from "@thock/ui/icons/heading";
import Italic from "@thock/ui/icons/italic";
import Link from "@thock/ui/icons/link";
import List from "@thock/ui/icons/list";
import ListChecks from "@thock/ui/icons/list-checks";
import { Button } from "@thock/ui/shadcn/button";
import { cn } from "@thock/ui/shadcn/utils";
import { liveMarkdown } from "./live-markdown";
import { FORMATS, formatted, type Format } from "./markdown-edit";

const ICON: Record<Format, IconType> = { bold: Bold, italic: Italic, code: Code, heading: Heading, list: List, tasks: ListChecks, link: Link };
const KEYS = { "Mod-b": "bold", "Mod-i": "italic", "Mod-k": "link" } as const;

function apply(view: EditorView, format: Format) {
  const { from, to } = view.state.selection.main;
  const change = formatted(view.state.doc.toString(), from, to, format);
  view.dispatch({
    changes: { from: change.from, to: change.to, insert: change.text },
    selection: { anchor: change.start, head: change.end },
    scrollIntoView: true,
    userEvent: "input",
  });
  view.focus();
}

/**
 * A Markdown field that shows the result while it is written
 * (`live-markdown.ts`), with buttons for people who do not know the marks.
 * Enter continues a list, Ctrl+Enter submits, Ctrl+B, I and K format.
 */
export default function MarkdownEditor(props: {
  value: string;
  label: string;
  placeholder?: string;
  autoFocus?: boolean;
  /** The buttons show only while it is being written in. */
  quiet?: boolean;
  onChange: (value: string) => void;
  onSubmit: () => void;
  className?: string;
}) {
  const { t } = useTranslation();
  const host = useRef<HTMLDivElement>(null);
  const editor = useRef<EditorView | null>(null);
  // The editor lives as long as the field; it calls the latest handlers.
  const latest = useRef(props);
  useEffect(() => {
    latest.current = props;
  });

  useEffect(() => {
    const { value, label, placeholder: hint, autoFocus } = latest.current;
    const view = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: value,
        extensions: [
          Prec.highest(
            keymap.of([
              { key: "Mod-Enter", run: () => (latest.current.onSubmit(), true) },
              // Ctrl+K is also the command palette: it must not hear it.
              ...Object.entries(KEYS).map(([key, format]) => ({ key, run: (v: EditorView) => (apply(v, format), true), stopPropagation: true })),
            ]),
          ),
          history(),
          markdown({ base: markdownLanguage }),
          keymap.of([...defaultKeymap, ...historyKeymap]),
          EditorView.lineWrapping,
          EditorView.contentAttributes.of({ "aria-label": label, "aria-multiline": "true", spellcheck: "true" }),
          hint ? placeholder(hint) : [],
          EditorView.updateListener.of((u) => {
            if (u.docChanged) latest.current.onChange(u.state.doc.toString());
          }),
          liveMarkdown,
        ],
      }),
    });
    editor.current = view;
    if (autoFocus) view.focus();
    return () => {
      editor.current = null;
      view.destroy();
    };
  }, []);

  // A value set from outside: a comment cleared once it is sent.
  useEffect(() => {
    const view = editor.current;
    if (view && view.state.doc.toString() !== props.value) {
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: props.value } });
    }
  }, [props.value]);

  return (
    <div className="group/editor overflow-hidden rounded-xl border border-input focus-within:border-ring focus-within:ring-[3px] focus-within:ring-ring/50">
      <div
        className={cn("flex flex-wrap items-center gap-0.5 border-b bg-muted/40 p-1", props.quiet && "hidden group-focus-within/editor:flex")}
        // The text keeps the focus: WebKit gives none to a pressed button, and the bar would go.
        onMouseDown={(e) => e.preventDefault()}
      >
        {FORMATS.map((format) => {
          const Glyph = ICON[format];
          const name = t(`views.tracker.format.${format}`);
          return (
            <Button
              key={format}
              type="button"
              variant="ghost"
              size="icon-sm"
              className="size-7"
              title={name}
              aria-label={name}
              onClick={() => editor.current && apply(editor.current, format)}
            >
              <Glyph />
            </Button>
          );
        })}
      </div>
      <div ref={host} className={cn("cursor-text", props.className)} onClick={(e) => e.target === e.currentTarget && editor.current?.focus()} />
    </div>
  );
}
