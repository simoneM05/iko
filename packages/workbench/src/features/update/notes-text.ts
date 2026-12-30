/**
 * Entries before the format of docs/release-notes.md wrote the title as
 * "✅ **Title**" and the sections as a line in bold: turn both into headings,
 * so every version reads the same.
 */
function withHeadings(text: string): string {
  return text.replace(/^[^\w*\n]*\*\*([^*\n]+)\*\*$/gm, (_, title: string, offset: number) =>
    offset === 0 ? `# ${title}` : `## ${title}`,
  );
}

/** Markdown as plain words: no pictures, no marks, links as their text. */
export function plainText(markdown: string): string {
  return markdown
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\*\*|`/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** The first sentence of a section, for the list of highlights. */
export function firstSentence(markdown: string): string {
  const text = plainText(markdown.trim().split(/\n{2,}/).find((block) => plainText(block)) ?? "");
  return /^.*?[.!?](?=\s+["“(]?\p{Lu}|$)/u.exec(text)?.[0] ?? text;
}

export interface NotesSection {
  /** The heading, and what is under it. */
  title: string;
  body: string;
  /** Changes, for a list ("Improvements", "Fixes"); 0 for a story. */
  changes: number;
}

export interface NotesText {
  title: string;
  /** What comes before the first heading, and the list an old entry opens with. */
  opening: string;
  openingList: string;
  /** Told in words, then the lists of smaller changes. */
  stories: NotesSection[];
  lists: NotesSection[];
}

/** An entry cut at its headings. */
export function readNotes(entry: string): NotesText {
  const [head, ...rest] = withHeadings(entry).split(/^## /m);
  const title = /^# (.+)$/m.exec(head);
  const opening = title ? head.replace(title[0], "").trim() : head.trim();
  const listAt = opening.search(/^- /m);
  const sections = rest.map((part) => {
    const end = part.indexOf("\n");
    const body = end < 0 ? "" : part.slice(end + 1).trim();
    return {
      title: (end < 0 ? part : part.slice(0, end)).trim(),
      body,
      changes: body.startsWith("- ") ? (body.match(/^- /gm) ?? []).length : 0,
    };
  });
  return {
    title: title?.[1].trim() ?? "",
    opening: (listAt < 0 ? opening : opening.slice(0, listAt)).trim(),
    openingList: listAt < 0 ? "" : opening.slice(listAt),
    stories: sections.filter((section) => section.changes === 0),
    lists: sections.filter((section) => section.changes > 0),
  };
}
