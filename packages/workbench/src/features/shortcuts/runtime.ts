import { commandRegistry } from "@thock/ipc/registry";
import { listenSettingsChanged } from "@thock/ipc/events";
import { resolveShortcut, shortcutActions } from "./actions";
import { registerKeydownHandler } from "./dispatcher";
import {
  isEditableShortcutTarget,
  matchesShortcutForPlatform,
} from "./shortcuts";
import { useShortcutsStore } from "./store";

/**
 * Shortcut binding runtime. startShortcutRuntime() is called once when App mounts:
 * it registers one handler with the global dispatcher; on keydown it matches the effective bindings in shortcutActions table order
 * (settings value first, default as fallback), and on a hit runs the action's registered component
 * handler, or its commandRegistry command when no component handler exists.
 */

export type ShortcutHandler = () => void;

const handlers = new Map<string, Set<ShortcutHandler>>();

/** Component-scoped actions register callbacks here (terminal, sidebar search, editor save, etc.).
 *  One action may have several registrants (e.g. each editor instance); all are called and each checks for itself. */
export function registerShortcutHandler(
  actionId: string,
  handler: ShortcutHandler,
): () => void {
  let set = handlers.get(actionId);
  if (!set) {
    set = new Set();
    handlers.set(actionId, set);
  }
  set.add(handler);
  return () => {
    set.delete(handler);
    if (set.size === 0) handlers.delete(actionId);
  };
}

/** Runs an action's registered handlers as if its shortcut had been pressed
 *  (buttons that mirror a shortcut, e.g. the sidebar's search field opening
 *  the command palette). Returns false when nothing is registered. */
export function runShortcutAction(actionId: string): boolean {
  const local = handlers.get(actionId);
  if (!local || local.size === 0) return false;
  for (const handler of Array.from(local)) handler();
  return true;
}

let started = false;

export function startShortcutRuntime(): () => void {
  if (started) return () => {};
  started = true;

  void useShortcutsStore.getState().reload();
  let cancelled = false;
  let unlistenSettings: (() => void) | undefined;
  void listenSettingsChanged(() => void useShortcutsStore.getState().reload()).then(
    (unlisten) => {
      if (cancelled) unlisten();
      else unlistenSettings = unlisten;
    },
  );

  const unregisterKeydown = registerKeydownHandler((event) => {
    const values = useShortcutsStore.getState().values;
    for (const action of shortcutActions) {
      const value = resolveShortcut(action, values);
      if (!value) continue;
      if (event.repeat && !action.allowRepeat) continue;
      if (
        action.editableGuard &&
        (isEditableShortcutTarget(event.target) ||
          isEditableShortcutTarget(document.activeElement))
      ) {
        continue;
      }
      if (!matchesShortcutForPlatform(event, value)) continue;
      const local = handlers.get(action.id);
      const command = action.commandId
        ? commandRegistry.get(action.commandId)
        : undefined;
      if (!local && !command) continue;
      event.preventDefault();
      if (local) {
        for (const handler of Array.from(local)) handler();
      } else {
        command?.run();
      }
      return;
    }
  });

  return () => {
    cancelled = true;
    unlistenSettings?.();
    unregisterKeydown();
    started = false;
  };
}
