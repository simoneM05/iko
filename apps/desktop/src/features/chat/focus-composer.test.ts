import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { focusComposerWhenVisible } from "@thock/chat/features/chat/focus-composer";

/**
 * Helper that focuses the composer after switching back to the chat center
 * surface. Center surfaces toggle via visibility:hidden, and browsers silently
 * ignore focus() on hidden elements; jsdom does not simulate that, so a
 * controlled focus() simulates "still inside a hidden surface for the first few
 * frames", pinning down "retry within the time window + stop once focused".
 */
const frames: FrameRequestCallback[] = [];

function flushFrame() {
  const pending = frames.splice(0, frames.length);
  pending.forEach((cb) => cb(0));
}

let editable: HTMLDivElement;

function makeRef(focus: () => void) {
  return { current: { focus } };
}

beforeEach(() => {
  frames.length = 0;
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
    frames.push(cb);
    return frames.length;
  });
  editable = document.createElement("div");
  // jsdom does not implement contentEditable (it does not even reflect the
  // attribute), while in a real browser React renders `contenteditable="true"`,
  // so the test sets the attribute itself.
  editable.setAttribute("contenteditable", "true");
  editable.tabIndex = 0;
  document.body.appendChild(editable);
});

afterEach(() => {
  vi.unstubAllGlobals();
  editable.remove();
});

describe("focusComposerWhenVisible", () => {
  it("retries until the hidden surface becomes visible, then stops", () => {
    let visible = false;
    focusComposerWhenVisible(makeRef(() => (visible ? editable.focus() : undefined)) as never);

    flushFrame();
    expect(document.activeElement).not.toBe(editable);

    // The center surface is back (~250ms measured, frame 2 here): the next attempt should get focus.
    visible = true;
    flushFrame();
    expect(document.activeElement).toBe(editable);

    // Focused → no new frame is scheduled (no ongoing focus stealing).
    expect(frames.length).toBe(0);
  });

  it("stops as soon as a visible field has focus, so a deliberate click is not stolen", () => {
    const other = document.createElement("input");
    document.body.appendChild(other);
    other.focus();

    const focus = vi.fn(() => editable.focus());
    focusComposerWhenVisible(makeRef(focus) as never);
    flushFrame();

    expect(document.activeElement).toBe(other);
    expect(focus).not.toHaveBeenCalled();
    expect(frames.length).toBe(0);
    other.remove();
  });

  it("still focuses when the only focused field is inside a hidden surface", () => {
    // A covered file editor may still hold activeElement: that is not the
    // user's intent and must not stop the composer from getting the caret.
    const hiddenSurface = document.createElement("div");
    hiddenSurface.className = "invisible";
    const editor = document.createElement("div");
    editor.setAttribute("contenteditable", "true");
    editor.tabIndex = 0;
    hiddenSurface.appendChild(editor);
    document.body.appendChild(hiddenSurface);
    editor.focus();

    focusComposerWhenVisible(makeRef(() => editable.focus()) as never);
    flushFrame();

    expect(document.activeElement).toBe(editable);
    hiddenSurface.remove();
  });

  it("gives up after the time window instead of looping forever", () => {
    const now = vi.spyOn(performance, "now");
    now.mockReturnValue(0);
    focusComposerWhenVisible(makeRef(() => {}) as never, 50);
    flushFrame();
    // Time window exhausted: no further frame is scheduled.
    now.mockReturnValue(1000);
    flushFrame();
    expect(frames.length).toBe(0);
    now.mockRestore();
  });
});
