/**
 * Undo and redo of the message being written. The field rebuilds its own DOM
 * (chips, drafts, recalled prompts), which empties the browser's history: this
 * one keeps texts instead, one list per conversation.
 */

interface UndoStep {
  text: string;
  caret: number;
}

interface History {
  past: UndoStep[];
  present: UndoStep;
  future: UndoStep[];
  /** When the present was last typed into; 0 = the next edit is a new step. */
  typedAt: number;
}

const MAX_STEPS = 200;
const MAX_CONVERSATIONS = 30;
/** A pause longer than this starts a new step. */
const PAUSE_MS = 1000;

export class ComposerUndo {
  private readonly histories = new Map<string, History>();

  /** The text a conversation shows, set from outside: a draft that came back,
   *  an attachment removed. A field emptied by sending has nothing to undo. */
  show(key: string, text: string): void {
    const history = this.histories.get(key);
    if (history?.present.text === text) return;
    if (!history || text === "") this.start(key, text);
    else this.push(history, { text, caret: text.length });
  }

  /** An edit by the user. Letters typed in a row are one step, by the word. */
  edit(key: string, text: string, caret: number, now = Date.now()): void {
    const history = this.histories.get(key) ?? this.start(key, "");
    const before = history.present;
    if (text === before.text) {
      if (caret >= 0) before.caret = caret;
      return;
    }
    const step = { text, caret: caret < 0 ? text.length : caret };
    const one = Math.abs(text.length - before.text.length) === 1;
    const typed = text.length > before.text.length ? text.slice(step.caret - 1, step.caret) : "";
    const goesOn = one && now - history.typedAt < PAUSE_MS && !/\s/.test(typed);
    if (goesOn) {
      history.present = step;
      history.future = [];
    } else {
      this.push(history, step);
    }
    history.typedAt = one ? now : 0;
  }

  undo(key: string): UndoStep | null {
    return this.travel(key, "past", "future");
  }

  redo(key: string): UndoStep | null {
    return this.travel(key, "future", "past");
  }

  private travel(key: string, from: "past" | "future", to: "past" | "future"): UndoStep | null {
    const history = this.histories.get(key);
    const step = history?.[from].pop();
    if (!history || !step) return null;
    history[to].push(history.present);
    history.present = step;
    history.typedAt = 0;
    return step;
  }

  private push(history: History, step: UndoStep): void {
    history.past.push(history.present);
    if (history.past.length > MAX_STEPS) history.past.shift();
    history.present = step;
    history.future = [];
    history.typedAt = 0;
  }

  private start(key: string, text: string): History {
    const history: History = { past: [], present: { text, caret: text.length }, future: [], typedAt: 0 };
    this.histories.delete(key);
    this.histories.set(key, history);
    if (this.histories.size > MAX_CONVERSATIONS) this.histories.delete(this.histories.keys().next().value!);
    return history;
  }
}

/** Ctrl/Cmd+Z, with Shift to redo; Ctrl+Y too. */
export function undoKey(event: { key: string; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; altKey: boolean }): "undo" | "redo" | null {
  if (event.altKey || !(event.ctrlKey || event.metaKey)) return null;
  const key = event.key.toLowerCase();
  if (key === "z") return event.shiftKey ? "redo" : "undo";
  return key === "y" && !event.shiftKey ? "redo" : null;
}
