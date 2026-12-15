import { resolveShortcut, shortcutActions, type ShortcutSettingKey } from "./actions";
import { splitShortcutForPlatform } from "./shortcuts";
import { useShortcutsStore } from "./store";

/** The effective binding of `actionId` as space-separated key names
 *  ("Ctrl Shift G"), the form the kit's Kbd draws as keycaps. Null when the
 *  action is unknown or unbound, so hints never show a key that does nothing. */
export function shortcutKeys(
  actionId: string,
  values: Partial<Record<ShortcutSettingKey, string | null>>,
): string | null {
  const action = shortcutActions.find((a) => a.id === actionId);
  if (!action) return null;
  const parts = splitShortcutForPlatform(resolveShortcut(action, values));
  return parts && parts.length > 0 ? parts.join(" ") : null;
}

/** Live version of shortcutKeys: follows rebinding in Settings › Shortcuts. */
export function useShortcutKeys(actionId: string): string | null {
  const values = useShortcutsStore((s) => s.values);
  return shortcutKeys(actionId, values);
}
