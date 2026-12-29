import DOMPurify from "dompurify";
import { mentionToken, pathName, splitReferences, type AttachmentRef, type TextPiece } from "../../../features/chat/attachment-refs";

export { mentionToken };

/** An active `@` autocomplete trigger at the caret: `start` is the offset
 * of the `@` itself, `query` is the text typed after it. */
export interface MentionTrigger {
  start: number;
  query: string;
}

/**
 * Find the `@` mention trigger spanning the caret, if any. A trigger is an
 * `@` preceded by start-of-text or whitespace, followed by the query: no
 * whitespace and no further `@` between it and the caret. Chips flatten to
 * their `@path` mention but always carry a trailing space (and the chip
 * itself is atomic), so a caret behind an inserted chip never re-triggers.
 * A path that walks up (`@../`) may hold both, each after a backslash
 * (see parent-folders.ts).
 */
export function findMentionTrigger(text: string, caret: number): MentionTrigger | null {
  if (caret <= 0 || caret > text.length) return null;
  let start = caret - 1;
  while (start >= 0) {
    const ch = text[start];
    if (ch === "@" || /\s/.test(ch)) {
      if (text[start - 1] !== "\\") break;
      start--;
    }
    start--;
  }
  if (start < 0 || text[start] !== "@") return null;
  // `x@y` (emails, handles) is not a mention trigger.
  if (start > 0 && !/\s/.test(text[start - 1])) return null;
  const query = text.slice(start + 1, caret);
  const walksUp = query.startsWith("..");
  if (!walksUp && /[\s@]/.test(query)) return null;
  // Bound the query so a huge whitespace-free run never feeds the matcher.
  if (query.length > (walksUp ? 1024 : 128)) return null;
  return { start, query };
}

/** Characters a chat's title may take after the `@`. */
const SPACED_QUERY = 128;

/**
 * Like `findMentionTrigger`, and past the spaces too as long as what follows
 * the `@` is the name of a chat: titles are made of several words. Paths
 * (`@/`, `@"`, `@../`) have their own rules and are left to them.
 */
export function findChatMentionTrigger(
  text: string,
  caret: number,
  isChat: (query: string) => boolean,
): MentionTrigger | null {
  const plain = findMentionTrigger(text, caret);
  if (plain || caret <= 0 || caret > text.length) return plain;
  const start = text.lastIndexOf("@", caret - 1);
  if (start < 0 || caret - start - 1 > SPACED_QUERY) return null;
  if (start > 0 && !/\s/.test(text[start - 1])) return null;
  const query = text.slice(start + 1, caret);
  if (!/^[^\s/".]/.test(query) || !/\s/.test(query) || /[\r\n]/.test(query)) return null;
  return isChat(query) ? { start, query } : null;
}

/**
 * Inline file-tag ("chip") support for the composer's contentEditable field,
 * ported from desktop-cc-gui's useFileTags.
 *
 * Model: the field's text is the source of truth. A mention is the plain
 * text `@<absolute-path>`, an attachment is cited as `[Photo 1]`;
 * renderFileTags re-renders each as a non-editable chip span with the name,
 * and extractText flattens the DOM back to text, so what the user sees and
 * what gets sent never diverge.
 */

export const FILE_TAG_CLASS = "composer-file-tag";

/**
 * Set on the editable while `insertTextAtCaret` is applying an editing
 * command. The command fires `input` synchronously; the composer must ignore
 * that event, or `renderFileTags` will replace innerHTML mid-command (which
 * clears the undo step just opened, and can make the command fail so the DOM
 * fallback inserts the text a second time).
 */
export const COMPOSER_INSERTING_ATTR = "data-composer-inserting";

function escapeHtmlText(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** What is attached to the message written in each field: decides which
 *  `[name]` is a chip. On the element, so every rebuild of it agrees. */
const references = new WeakMap<HTMLElement, readonly AttachmentRef[]>();

export function setReferences(el: HTMLElement, refs: readonly AttachmentRef[]): void {
  references.set(el, refs);
}

/** Replace the field's content with a text, chips included. */
export function setEditableContent(el: HTMLElement, text: string): void {
  el.innerHTML = sanitizeEditableHtml(htmlFromText(text, references.get(el)));
}

/**
 * Flatten the editable DOM to plain text: chips become their `@path`
 * mention, <br> and block elements become newlines.
 */
export function extractText(el: HTMLElement): string {
  return flatten(el);
}

/** Flatten any node (editable, fragment) to plain text with the chip rules. */
function flatten(root: Node): string {
  let out = "";
  const walk = (node: Node, isFirstBlock: boolean) => {
    if (node.nodeType === Node.TEXT_NODE) {
      out += node.textContent ?? "";
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const element = node as HTMLElement;
    if (element.classList.contains(FILE_TAG_CLASS)) {
      // Round-trip the original token so quoted (spaced) paths survive
      // chip → text → chip cycles intact.
      out += element.getAttribute("data-mention") ?? "";
      return;
    }
    if (element.tagName === "BR") {
      out += "\n";
      return;
    }
    const isBlock = element.tagName === "DIV" || element.tagName === "P";
    if (isBlock && !isFirstBlock) out += "\n";
    let first = true;
    node.childNodes.forEach((child) => {
      walk(child, first);
      first = false;
    });
  };
  let first = true;
  root.childNodes.forEach((child) => {
    walk(child, first);
    first = false;
  });
  return out;
}

/**
 * Caret position as a character offset into extractText(el). Chip spans
 * count as their mention text (`@path`), so offsets survive re-renders.
 */
export function getCaretOffset(el: HTMLElement): number {
  const selection = window.getSelection();
  if (!selection || selection.rangeCount === 0) return -1;
  const range = selection.getRangeAt(0);
  if (!el.contains(range.startContainer)) return -1;
  // Everything before the caret, flattened with the chip rules. Cloning the
  // leading range sidesteps the caret sitting in an ELEMENT container
  // (e.g. right after an inserted node) where a node walk never matches.
  const preRange = document.createRange();
  preRange.setStart(el, 0);
  preRange.setEnd(range.startContainer, range.startOffset);
  return flatten(preRange.cloneContents()).length;
}

/**
 * Caret x relative to the composer wrapper, clamped so a `menuWidth`-px
 * popover anchored there stays inside the wrapper. Shared by the
 * `@`-mention and `/`-command pickers.
 */
export function caretLeftPx(wrapper: HTMLElement | null, menuWidth: number): number {
  const selection = window.getSelection();
  if (!wrapper || !selection || selection.rangeCount === 0) return 0;
  const rect = selection.getRangeAt(0).getBoundingClientRect();
  const wrap = wrapper.getBoundingClientRect();
  // A collapsed range in an element container (right after a chip) reports
  // a zero rect in WKWebView — fall back to the wrapper's left edge.
  const raw = (rect.left || wrap.left) - wrap.left;
  return Math.max(0, Math.min(raw, Math.max(0, wrap.width - menuWidth)));
}

/** Inverse of getCaretOffset: place the caret at a text offset. */
export function setCaretOffset(el: HTMLElement, target: number) {
  const selection = window.getSelection();
  if (!selection) return;
  let offset = 0;
  let placed = false;
  const place = (node: Node, offsetInNode: number) => {
    const range = document.createRange();
    range.setStart(node, offsetInNode);
    range.collapse(true);
    selection.removeAllRanges();
    selection.addRange(range);
    placed = true;
  };
  const walk = (node: Node, isFirstBlock: boolean) => {
    if (placed) return;
    if (node.nodeType === Node.TEXT_NODE) {
      const len = node.textContent?.length ?? 0;
      if (offset + len >= target) {
        place(node, Math.max(0, target - offset));
        return;
      }
      offset += len;
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const element = node as HTMLElement;
    if (element.classList.contains(FILE_TAG_CLASS)) {
      offset += (element.getAttribute("data-mention") ?? "").length;
      return;
    }
    if (element.tagName === "BR") {
      offset += 1;
      return;
    }
    const isBlock = element.tagName === "DIV" || element.tagName === "P";
    if (isBlock && !isFirstBlock) offset += 1;
    let first = true;
    node.childNodes.forEach((child) => {
      walk(child, first);
      first = false;
    });
  };
  let first = true;
  el.childNodes.forEach((child) => {
    walk(child, first);
    first = false;
  });
  if (!placed) {
    // Past the end: caret after the last node.
    const range = document.createRange();
    range.selectNodeContents(el);
    range.collapse(false);
    selection.removeAllRanges();
    selection.addRange(range);
  }
}

function chipHtml(piece: TextPiece): string {
  const { ref, path } = piece;
  const name = ref?.name ?? pathName(path ?? "");
  const token = escapeHtmlText(piece.text);
  return (
    `<span class="${FILE_TAG_CLASS} k-ref" contenteditable="false" data-mention="${token}"` +
    (ref ? ` data-ref="${token}"` : "") +
    (path ? ` data-file-path="${escapeHtmlText(path)}" title="${escapeHtmlText(path)}"` : "") +
    (ref?.chat ? ` data-chat=""` : "") +
    (ref?.hint ? ` title="${escapeHtmlText(ref.hint)}"` : "") +
    (ref?.unread ? ` data-unread="${escapeHtmlText(ref.unread)}"` : "") +
    `>${escapeHtmlText(name)}</span>`
  );
}

/** What a chip says of its chat can change while it is there. */
function describeChip(chip: HTMLElement, { hint, unread }: AttachmentRef): void {
  for (const [name, value] of [["title", hint], ["data-unread", unread]] as const) {
    if (value === undefined) chip.removeAttribute(name);
    else if (chip.getAttribute(name) !== value) chip.setAttribute(name, value);
  }
}

/** Build the editable's innerHTML from plain text (references → chips). */
export function htmlFromText(text: string, refs: readonly AttachmentRef[] = []): string {
  return splitReferences(text, refs)
    .map((piece) => (piece.ref || piece.path ? chipHtml(piece) : escapeHtmlText(piece.text).replace(/\n/g, "<br>")))
    .join("");
}

/**
 * Sanitize chip HTML at the innerHTML trust boundary. Everything
 * htmlFromText interpolates is already escaped; this
 * makes the invariant provable at each sink. `contenteditable` is
 * allowlisted because DOMPurify's default profile strips it and the chips
 * must stay non-editable.
 */
export function sanitizeEditableHtml(html: string): string {
  return DOMPurify.sanitize(html, { ADD_ATTR: ["contenteditable"] });
}

/**
 * Convert every unrendered reference in the editable into a chip, and a chip
 * whose attachment is gone back into text, preserving the caret. No-op when
 * nothing changes (so typing `@` or a partial path never rebuilds the DOM).
 */
export function renderFileTags(el: HTMLElement): void {
  const refs = references.get(el) ?? [];
  const byToken = new Map(refs.map((ref) => [ref.token, ref]));
  let stale = false;
  const walk = (node: Node) => {
    if (stale) return;
    if (node.nodeType === Node.TEXT_NODE) {
      stale = splitReferences(node.textContent ?? "", refs).some((piece) => piece.ref || piece.path);
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const element = node as HTMLElement;
    if (element.classList.contains(FILE_TAG_CLASS)) {
      const cited = element.getAttribute("data-ref");
      const ref = cited === null ? undefined : byToken.get(cited);
      stale = cited !== null && !ref;
      // In place: a rebuild would throw the undo steps away.
      if (ref?.chat) describeChip(element, ref);
      return;
    }
    node.childNodes.forEach(walk);
  };
  el.childNodes.forEach(walk);
  if (!stale) return;

  const caret = getCaretOffset(el);
  setEditableContent(el, extractText(el));
  if (caret >= 0) setCaretOffset(el, caret);
}

/** The selected part of the field as text, when it holds a chip: the browser
 *  would copy the name alone. Null leaves the copy to it. */
export function selectedReferenceText(el: HTMLElement): string | null {
  const selection = window.getSelection();
  if (!selection || selection.rangeCount === 0 || selection.isCollapsed) return null;
  const range = selection.getRangeAt(0);
  if (!el.contains(range.commonAncestorContainer)) return null;
  const part = range.cloneContents();
  return part.querySelector(`.${FILE_TAG_CLASS}`) ? flatten(part) : null;
}

/**
 * Put the caret where an editing command will insert: the current caret when
 * it already sits inside `el`, otherwise the end. Focus first when needed —
 * execCommand no-ops on an unfocused editing host — then re-pin the caret,
 * because focusing can park it at 0, wherever it was before.
 */
function ensureCaretIn(el: HTMLElement) {
  const selection = window.getSelection();
  const current = selection && selection.rangeCount > 0 ? selection.getRangeAt(0) : null;
  const inside = current && el.contains(current.startContainer) ? current.cloneRange() : null;
  const focused = document.activeElement === el;
  if (inside && focused) return;
  if (!focused) el.focus({ preventScroll: true });
  const range = inside ?? document.createRange();
  if (!inside) {
    range.selectNodeContents(el);
    range.collapse(false);
  }
  const sel = window.getSelection();
  sel?.removeAllRanges();
  sel?.addRange(range);
}

/**
 * Plain text as HTML the editing host can insert without parsing markup:
 * escaped text, newlines as <br> (same shape as htmlFromText). CRLF collapses
 * to one break so a Windows clipboard paste doesn't keep a stray `\r`.
 */
function textToInsertHtml(text: string): string {
  return escapeHtmlText(text).replace(/\r\n|\r|\n/g, "<br>");
}

/**
 * Insert plain text at the caret (or at the end when the caret is outside
 * the editable), converting newlines to <br>.
 *
 * Goes through insertHTML so the insert is its own undo step. Two failure
 * modes if it doesn't: a raw Range mutation never enters the undo stack, so
 * Ctrl+Z restores the pre-typing snapshot and takes the paste with it; and
 * insertText is swallowed by the still-open typing command, so the same
 * Ctrl+Z drops everything typed before the paste as well. insertHTML is not
 * a typing command, so it closes that group and undoes as one paste.
 * The command fires an input event; the caller still emits the change for
 * engines that don't. Falls back to a DOM insert where execCommand is
 * unavailable (jsdom).
 */
export function insertTextAtCaret(el: HTMLElement, text: string) {
  ensureCaretIn(el);
  el.setAttribute(COMPOSER_INSERTING_ATTR, "");
  let inserted = false;
  try {
    inserted = document.execCommand("insertHTML", false, textToInsertHtml(text));
  } catch {
    // Unsupported or rejected — fall through to the DOM insert.
    inserted = false;
  } finally {
    el.removeAttribute(COMPOSER_INSERTING_ATTR);
  }
  if (inserted) return;
  const selection = window.getSelection();
  let range: Range;
  if (selection && selection.rangeCount > 0 && el.contains(selection.getRangeAt(0).startContainer)) {
    range = selection.getRangeAt(0);
  } else {
    range = document.createRange();
    range.selectNodeContents(el);
    range.collapse(false);
  }
  range.deleteContents();

  const lines = text.split("\n");
  const fragment = document.createDocumentFragment();
  let lastNode: Node | null = null;
  lines.forEach((line, i) => {
    if (i > 0) {
      const br = document.createElement("br");
      fragment.appendChild(br);
      lastNode = br;
    }
    if (line) {
      const node = document.createTextNode(line);
      fragment.appendChild(node);
      lastNode = node;
    }
  });
  range.insertNode(fragment);
  if (lastNode) {
    const caretRange = document.createRange();
    caretRange.setStartAfter(lastNode);
    caretRange.collapse(true);
    selection?.removeAllRanges();
    selection?.addRange(caretRange);
  }
}
