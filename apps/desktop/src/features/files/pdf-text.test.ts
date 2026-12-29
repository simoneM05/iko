// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { isWhole, pageText, pdfItem, readPdfText } from "@thock/files/features/files/pdf/pdf-text";

const doc = (...pages: string[]) => vi.fn(async (page: number) => pages[page - 1]);

describe("text of a PDF", () => {
  it("joins the pieces of a page and keeps its line ends", () => {
    expect(pageText([
      { type: "beginMarkedContent" },
      { str: "Total", hasEOL: false }, { str: " 12 €", hasEOL: true }, { str: "Paid", hasEOL: true },
    ])).toBe("Total 12 €\nPaid");
  });

  it("gives the whole document, whatever page is in view", async () => {
    const read = await readPdfText(3, 2, doc("one", "", "three"));
    expect(read).toEqual({ text: "[Page 1]\none\n\n[Page 2]\n\n\n[Page 3]\nthree", from: 1, to: 3, pages: 3 });
    expect(isWhole(read!)).toBe(true);
  });

  it("over the limit gives the pages that fit from the one in view", async () => {
    const pages = doc("a".repeat(50), "b".repeat(50), "c".repeat(50), "d".repeat(50));
    const read = await readPdfText(4, 3, pages, 130);
    expect([read!.from, read!.to]).toEqual([3, 4]);
    expect(read!.text).not.toContain("aaa");
    // No page is read twice.
    expect(new Set(pages.mock.calls.map(([page]) => page)).size).toBe(pages.mock.calls.length);
  });

  it("cuts a single page that is over the limit", async () => {
    const read = await readPdfText(2, 1, doc("x".repeat(500), "y"), 100);
    expect(read!.text.length).toBeLessThanOrEqual(100);
    expect([read!.from, read!.to]).toEqual([1, 1]);
    // Also when it is the only page: what was left out must be said.
    const only = await readPdfText(1, 1, doc("x".repeat(500)), 100);
    expect(isWhole(only!)).toBe(false);
    expect(pdfItem("a.pdf", "a.pdf", only!)).toMatchObject({ name: "a.pdf p. 1", text: expect.stringContaining("(beginning of the text of the PDF, p. 1 of 1)") });
  });

  it("says when there is no text, as in a scan", async () => {
    expect(await readPdfText(2, 1, doc("", ""))).toBeNull();
  });

  it("names the file and the pages for the agent", () => {
    expect(pdfItem("docs/a.pdf", "a.pdf", { text: "T", from: 1, to: 3, pages: 3 }))
      .toEqual({ kind: "text", name: "a.pdf", text: "docs/a.pdf (text of the PDF, 3 pages)\n\nT" });
    expect(pdfItem("docs/a.pdf", "a.pdf", { text: "T", from: 2, to: 3, pages: 9 }))
      .toEqual({ kind: "text", name: "a.pdf pp. 2-3", text: "docs/a.pdf (text of the PDF, pp. 2-3 of 9)\n\nT" });
    expect(pdfItem("docs/a.pdf", "a.pdf", { text: "T", from: 1, to: 1, pages: 1 })).toMatchObject({ name: "a.pdf" });
  });

  it("never calls a selection the text of the document, even across all its pages", () => {
    expect(pdfItem("docs/a.pdf", "a.pdf", { text: "T", from: 1, to: 2, pages: 2 }, true))
      .toEqual({ kind: "text", name: "a.pdf pp. 1-2", text: "docs/a.pdf (selected text of the PDF, pp. 1-2 of 2)\n\nT" });
  });
});
