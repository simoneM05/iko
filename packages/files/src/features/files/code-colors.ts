import { LanguageDescription } from "@codemirror/language";
import { languages } from "@codemirror/language-data";
import { highlightCode, tagHighlighter, tags } from "@lezer/highlight";

/** A piece of a line, as [start, end) in characters, and the class of its colour. */
export type ColorSpan = [from: number, to: number, className: string];

/** The colours of the editor, light and dark. */
const colors = tagHighlighter([
  { tag: tags.keyword, class: "text-[#770088] dark:text-[#c678dd]" },
  { tag: [tags.string, tags.special(tags.string)], class: "text-[#aa1111] dark:text-[#98c379]" },
  { tag: tags.regexp, class: "text-[#ee4400] dark:text-[#56b6c2]" },
  { tag: [tags.number, tags.bool, tags.null, tags.atom], class: "text-[#116644] dark:text-[#d19a66]" },
  { tag: [tags.comment, tags.meta], class: "text-[#994400] dark:text-[#7d8799]" },
  { tag: [tags.typeName, tags.className, tags.namespace], class: "text-[#008855] dark:text-[#e5c07b]" },
  { tag: [tags.function(tags.variableName), tags.function(tags.propertyName), tags.definition(tags.variableName), tags.labelName], class: "text-[#0000cc] dark:text-[#61afef]" },
  { tag: [tags.tagName, tags.attributeName, tags.definition(tags.propertyName)], class: "text-[#0000cc] dark:text-[#e06c75]" },
  { tag: tags.heading, class: "font-semibold" },
]);

/** Past this a text stays plain: it is parsed in one go. */
const MAX_CHARACTERS = 200_000;

/** What colours the text of a file with this name, line by line; null when its
 *  language is not known or could not be loaded. */
export async function colorsFor(path: string): Promise<((text: string) => ColorSpan[][]) | null> {
  const known = LanguageDescription.matchFilename(languages, path.slice(path.lastIndexOf("/") + 1));
  const support = await known?.load().catch(() => null);
  if (!support) return null;
  const { parser } = support.language;
  return (text) => {
    const lines: ColorSpan[][] = [[]];
    if (text.length > MAX_CHARACTERS) return lines;
    let at = 0;
    highlightCode(
      text,
      parser.parse(text),
      colors,
      (piece, className) => {
        if (className) lines[lines.length - 1].push([at, at + piece.length, className]);
        at += piece.length;
      },
      () => {
        lines.push([]);
        at = 0;
      },
    );
    return lines;
  };
}
