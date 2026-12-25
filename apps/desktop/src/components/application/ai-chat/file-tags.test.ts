import { describe, expect, it, vi } from "vitest";
import {
  COMPOSER_INSERTING_ATTR,
  FILE_TAG_CLASS,
  insertTextAtCaret,
  mentionToken,
  extractText,
  renderFileTags,
  selectedReferenceText,
  setEditableContent,
  setReferences,
} from "@thock/chat/components/application/ai-chat/file-tags";

describe("mentionToken", () => {
  it("normalizes Windows paths to the /-rooted mention form", () => {
    expect(mentionToken("S:\\AIWorker\\thock/tests")).toBe(
      "@/S:/AIWorker/thock/tests",
    );
    expect(mentionToken("C:\\Users\\Me\\My Docs\\proj")).toBe(
      '@"/C:/Users/Me/My Docs/proj"',
    );
  });

  it("leaves canonical absolute paths untouched", () => {
    expect(mentionToken("/Users/me/proj")).toBe("@/Users/me/proj");
    expect(mentionToken("//wsl$/Ubuntu/home/u/proj")).toBe("@//wsl$/Ubuntu/home/u/proj");
  });
});

describe("renderFileTags", () => {
  it("renders a Windows-path mention as a chip", () => {
    // Regression: `@S:\…\path` used to skip the mention grammar entirely, so
    // tree-inserted mentions stayed plain text — no chip, no round-trip.
    const el = document.createElement("div");
    el.textContent = `${mentionToken("S:\\AIWorker\\thock/tests")} `;
    renderFileTags(el);
    const chip = el.querySelector(`.${FILE_TAG_CLASS}`);
    expect(chip).not.toBeNull();
    // The chip carries the canonical mention path (what gets sent), not the
    // native separator spelling.
    expect(chip?.getAttribute("data-file-path")).toBe(
      "/S:/AIWorker/thock/tests",
    );
  });
});

describe("references to attachments", () => {
  const photo = { kind: "image" as const, id: "/p/a.png", name: "Photo 1", token: "[Photo 1]" };
  const chips = (el: HTMLElement) => Array.from(el.querySelectorAll(`.${FILE_TAG_CLASS}`), (chip) => chip.textContent);

  it("are chips only while the attachment is there, and never change the text", () => {
    const text = "see [Photo 1], not [Photo 2]\nor <b> [x]";
    const el = document.createElement("div");
    setEditableContent(el, text);
    expect(chips(el)).toEqual([]);
    setReferences(el, [photo]);
    renderFileTags(el);
    expect(chips(el)).toEqual(["Photo 1"]);
    expect(extractText(el)).toBe(text);
    setReferences(el, []);
    renderFileTags(el);
    expect(chips(el)).toEqual([]);
    expect(extractText(el)).toBe(text);
  });

  it("copy as they are written, not as they look", () => {
    const el = document.createElement("div");
    document.body.appendChild(el);
    try {
      setReferences(el, [photo]);
      setEditableContent(el, "see [Photo 1] and more");
      const range = document.createRange();
      range.selectNodeContents(el);
      window.getSelection()!.removeAllRanges();
      window.getSelection()!.addRange(range);
      expect(selectedReferenceText(el)).toBe("see [Photo 1] and more");
      setEditableContent(el, "plain");
      range.selectNodeContents(el);
      window.getSelection()!.removeAllRanges();
      window.getSelection()!.addRange(range);
      expect(selectedReferenceText(el)).toBeNull();
    } finally {
      el.remove();
    }
  });
});

describe("insertTextAtCaret", () => {
  function mount(): HTMLDivElement {
    const el = document.createElement("div");
    el.contentEditable = "true";
    document.body.appendChild(el);
    return el;
  }

  function mockExecCommand(implementation: Document["execCommand"]) {
    const original = document.execCommand;
    const exec = vi.fn(implementation);
    Object.defineProperty(document, "execCommand", {
      configurable: true,
      writable: true,
      value: exec,
    });
    return {
      exec,
      restore: () => {
        Object.defineProperty(document, "execCommand", {
          configurable: true,
          writable: true,
          value: original,
        });
      },
    };
  }

  it("inserts through insertHTML so a paste is its own undo step", () => {
    const el = mount();
    const command = mockExecCommand(() => true);
    try {
      insertTextAtCaret(el, "a <b>\r\n&\n");
      // Not insertText: that gets merged into the still-open typing command,
      // and one Ctrl+Z then drops the typed text together with the paste.
      expect(command.exec).toHaveBeenCalledWith("insertHTML", false, "a &lt;b&gt;<br>&amp;<br>");
      // Command succeeded — the DOM fallback must not insert a second copy.
      expect(el.textContent).toBe("");
      expect(el.hasAttribute(COMPOSER_INSERTING_ATTR)).toBe(false);
    } finally {
      command.restore();
      el.remove();
    }
  });

  it("marks the editable while the command runs so input can be ignored", () => {
    const el = mount();
    let marked = false;
    const command = mockExecCommand(() => {
      marked = el.hasAttribute(COMPOSER_INSERTING_ATTR);
      return true;
    });
    try {
      insertTextAtCaret(el, "x");
      expect(marked).toBe(true);
    } finally {
      command.restore();
      el.remove();
    }
  });

  it("falls back to a DOM insert when insertHTML is unavailable", () => {
    const el = mount();
    const command = mockExecCommand(() => false);
    try {
      insertTextAtCaret(el, "a\nb");
      expect(el.querySelector("br")).not.toBeNull();
      expect(el.textContent).toBe("ab");
    } finally {
      command.restore();
      el.remove();
    }
  });
});
