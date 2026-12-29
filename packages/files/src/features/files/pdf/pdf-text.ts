import type { HandoffItem } from "@thock/workbench/handoff";

/** About 50 thousand tokens: what still fits in one message. */
export const MAX_TEXT_CHARS = 200_000;

export interface PdfText {
  text: string;
  from: number;
  to: number;
  pages: number;
  /** The only page taken was itself too long: this is its beginning. */
  cut?: boolean;
}

export const isWhole = (read: PdfText) => !read.cut && read.from === 1 && read.to === read.pages;

/** One piece of a page as pdf.js gives it; marks have no `str`. */
export type PdfTextItem = { str: string; hasEOL: boolean } | { type: string };

export const pageText = (items: readonly PdfTextItem[]) =>
  items.map((item) => ("str" in item ? item.str + (item.hasEOL ? "\n" : "") : "")).join("").trim();

/**
 * The text of the document, page by page. When it is over `max`, only the
 * pages that fit, starting from `current`: the one being read. Null = there is
 * no text at all.
 */
export async function readPdfText(
  pages: number,
  current: number,
  read: (page: number) => Promise<string>,
  max = MAX_TEXT_CHARS,
): Promise<PdfText | null> {
  const known = new Map<number, string>();
  const from = async (first: number): Promise<PdfText | null> => {
    let text = "";
    let to = first;
    let found = false;
    let cut = false;
    for (let page = first; page <= pages; page++) {
      const body = known.get(page) ?? await read(page);
      known.set(page, body);
      if (body) found = true;
      const part = `[Page ${page}]\n${body}\n\n`;
      if (text.length + part.length > max) {
        // A single page over the limit is cut, not dropped.
        if (page > first) break;
        text = part.slice(0, max);
        to = page;
        cut = true;
        break;
      }
      text += part;
      to = page;
    }
    return found ? { text: text.trimEnd(), from: first, to, pages, ...(cut && { cut }) } : null;
  };
  const start = await from(1);
  if (current <= 1 || (start && isWhole(start))) return start;
  return (await from(current)) ?? start;
}

const pagesOf = (from: number, to: number) => (from === to ? `p. ${from}` : `pp. ${from}-${to}`);

/** Text of a PDF as an item: the chip is "report.pdf p. 3", and the text says
 *  which file and pages it comes from. */
export function pdfItem(reference: string, name: string, read: PdfText, selection = false): HandoffItem {
  const where = pagesOf(read.from, read.to);
  const item = (label: string, what: string): HandoffItem =>
    ({ kind: "text", name: label, text: `${reference} (${what})\n\n${read.text}` });
  if (selection) return item(`${name} ${where}`, `selected text of the PDF, ${where} of ${read.pages}`);
  if (isWhole(read)) return item(name, `text of the PDF, ${read.pages} ${read.pages === 1 ? "page" : "pages"}`);
  return item(`${name} ${where}`, `${read.cut ? "beginning of the text" : "text"} of the PDF, ${where} of ${read.pages}`);
}
