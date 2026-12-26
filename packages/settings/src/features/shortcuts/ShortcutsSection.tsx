import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import type { KeyboardEvent as ReactKeyboardEvent } from "react";
import RotateCcw from "@thock/ui/icons/rotate-ccw";
import { FOCUS, HeaderActions, PILL, PILL_QUIET, SearchField } from "@thock/ui/components/application/settings/page-kit";
import { SettingsRow } from "@thock/ui/components/application/settings/settings-rows";
import { cn } from "@thock/ui/shadcn/utils";
import { ipc, type AppSettings } from "@thock/ipc";
import {
  defaultShortcutFor,
  resolveShortcut,
  shortcutActions,
  type ShortcutAction,
  type ShortcutCategory,
  type ShortcutSettingKey,
} from "@thock/workbench/features/shortcuts/actions";
import {
  buildShortcutValue,
  formatShortcutForPlatform,
  splitShortcutForPlatform,
} from "@thock/workbench/features/shortcuts/shortcuts";
import { Keys, PrefCard, PrefGroup, PrefPage, ResetTab } from "../settings/pref-rows";

/** Group display order. */
const CATEGORY_ORDER: ShortcutCategory[] = [
  "sessions",
  "app",
  "panels",
  "editor",
  "view",
];

/** The same keys on this system: the defaults are written "cmd+w", which on
 *  Linux and Windows is the "ctrl+w" that gets recorded. */
const sameKeys = (a: string | null | undefined, b: string | null | undefined) =>
  a && b ? formatShortcutForPlatform(a) === formatShortcutForPlatform(b) : !a && !b;

/** The keys of a row, which are also where the new ones are recorded. The hint
 *  lies over the keys, so starting and leaving never changes the width. */
function KeysButton({
  action,
  value,
  recording,
  onRecording,
  onKeyDown,
}: {
  action: string;
  value: string | null;
  recording: boolean;
  onRecording: (on: boolean) => void;
  onKeyDown: (event: ReactKeyboardEvent<HTMLButtonElement>) => void;
}) {
  const { t } = useTranslation();
  const text = value ? formatShortcutForPlatform(value) : t("shortcuts.notSet");
  return (
    <button
      type="button"
      aria-label={t("pages.simple.shortcuts.change", { action, keys: text })}
      title={t("shortcuts.clearTooltip")}
      onFocus={() => onRecording(true)}
      onBlur={() => onRecording(false)}
      // WebKit does not focus a button on click.
      onClick={(event) => event.currentTarget.focus()}
      onKeyDown={onKeyDown}
      className={cn("group grid min-h-9 cursor-pointer items-center justify-items-end rounded-[10px] py-1 pl-1 *:[grid-area:1/1]", FOCUS)}
    >
      <span className={cn("flex", recording && "invisible")}>
        {value ? (
          <Keys keys={splitShortcutForPlatform(value) ?? [text]} />
        ) : (
          <span className="text-small text-muted-foreground group-hover:text-foreground">{text}</span>
        )}
      </span>
      <span aria-live="polite" className={cn("pr-1 text-small whitespace-nowrap text-muted-foreground", !recording && "invisible")}>
        {t("pages.simple.shortcuts.press")}
      </span>
    </button>
  );
}

/**
 * Settings → Shortcuts: the editor for the shortcutActions metadata table.
 * Focus the keys of a row and press the new ones to save; Backspace/Delete
 * clears (unbound), Esc cancels. Keys another action already has are refused
 * and said on the row. "Reset" writes back the default keys.
 */
export function ShortcutsSection() {
  const { t } = useTranslation();
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [query, setQuery] = useState("");
  const [recordingId, setRecordingId] = useState<string | null>(null);
  const [conflictById, setConflictById] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void ipc
      .getAppSettings()
      .then((s) => {
        if (!cancelled) setSettings(s);
      })
      .catch((cause) => {
        if (!cancelled) setError(String(cause));
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Read-modify-write onto a fresh read so concurrent edits elsewhere
  // (general page, CLI pages) aren't clobbered. The runtime picks the change
  // up via the backend's settings://changed event.
  const save = useCallback(async (patch: Partial<AppSettings>) => {
    try {
      const latest = await ipc.getAppSettings();
      const next = { ...latest, ...patch };
      await ipc.updateAppSettings(next);
      setSettings(next);
      setError(null);
    } catch (cause) {
      setError(String(cause));
    }
  }, []);

  const setShortcut = useCallback(
    (setting: ShortcutSettingKey, value: string | null) => {
      void save({ [setting]: value });
    },
    [save],
  );

  const effectiveValues = useMemo(() => {
    const raw = settings ?? {};
    const values: Record<string, string | null> = {};
    for (const action of shortcutActions) {
      values[action.id] = resolveShortcut(action, raw);
    }
    return values;
  }, [settings]);

  const needle = query.trim().toLowerCase();
  // By name, or by the keys themselves ("ctrl", "K").
  const matches = (action: ShortcutAction) => {
    const value = effectiveValues[action.id];
    return (
      t(action.labelKey).toLowerCase().includes(needle) ||
      (!!value && formatShortcutForPlatform(value).toLowerCase().includes(needle))
    );
  };
  const groups = CATEGORY_ORDER.map((category) => ({
    category,
    actions: shortcutActions.filter((action) => action.category === category && (!needle || matches(action))),
  })).filter((group) => group.actions.length > 0);

  const handleRecordKeyDown = (
    event: ReactKeyboardEvent<HTMLButtonElement>,
    action: ShortcutAction,
  ) => {
    // Let Tab through (keeps form navigation); shift+tab can be recorded by
    // buildShortcutValue.
    if (event.key === "Tab" && !event.shiftKey) return;
    event.preventDefault();
    if (event.key === "Escape") {
      event.currentTarget.blur();
      return;
    }
    if (event.key === "Backspace" || event.key === "Delete") {
      // Empty string = explicitly unbound (unlike null/unset, which falls back
      // to the default).
      setShortcut(action.setting, "");
      setConflictById((prev) => ({ ...prev, [action.id]: "" }));
      event.currentTarget.blur();
      return;
    }
    const value = buildShortcutValue(event.nativeEvent);
    if (!value) return;
    const conflict = shortcutActions.find(
      (other) => other.id !== action.id && sameKeys(effectiveValues[other.id], value),
    );
    if (conflict) {
      setConflictById((prev) => ({
        ...prev,
        [action.id]: t("shortcuts.conflict", {
          action: t(conflict.labelKey),
        }),
      }));
      event.currentTarget.blur();
      return;
    }
    setConflictById((prev) => ({ ...prev, [action.id]: "" }));
    setShortcut(action.setting, value);
    event.currentTarget.blur();
  };

  const resetAll = () => {
    const patch: Partial<AppSettings> = {};
    for (const action of shortcutActions) {
      (patch as Record<string, string | null>)[action.setting] =
        defaultShortcutFor(action) ?? "";
    }
    void save(patch);
    setConflictById({});
  };

  const isDefault = (action: ShortcutAction) => sameKeys(effectiveValues[action.id], defaultShortcutFor(action));

  return (
    <PrefPage error={error}>
      <HeaderActions>
        <SearchField value={query} onChange={setQuery} label={t("pages.simple.shortcuts.search")} />
      </HeaderActions>
      {groups.length === 0 && (
        <p role="status" className="py-10 text-center text-ui text-muted-foreground">
          {t("pages.simple.shortcuts.none")}
        </p>
      )}
      {groups.map((group) => (
        <PrefGroup key={group.category} title={t(`shortcuts.groups.${group.category}`)}>
          <PrefCard>
            {group.actions.map((action) => {
              const recording = recordingId === action.id;
              return (
                <SettingsRow
                  key={action.id}
                  anchor={action.id}
                  label={t(action.labelKey)}
                  description={conflictById[action.id] || undefined}
                >
                  <span className="flex shrink-0 items-center gap-1.5">
                    {!isDefault(action) && (
                      <button
                        type="button"
                        aria-label={`${t("shortcuts.reset")}: ${t(action.labelKey)}`}
                        title={t("shortcuts.reset")}
                        onClick={() => {
                          setConflictById((prev) => ({ ...prev, [action.id]: "" }));
                          setShortcut(action.setting, defaultShortcutFor(action) ?? "");
                        }}
                        className={cn(PILL, PILL_QUIET, "w-[30px] justify-center px-0")}
                      >
                        <RotateCcw className="size-3.5" aria-hidden />
                      </button>
                    )}
                    <KeysButton
                      action={t(action.labelKey)}
                      value={effectiveValues[action.id] || null}
                      recording={recording}
                      onRecording={(on) => setRecordingId((cur) => (on ? action.id : cur === action.id ? null : cur))}
                      onKeyDown={(event) => handleRecordKeyDown(event, action)}
                    />
                  </span>
                </SettingsRow>
              );
            })}
          </PrefCard>
        </PrefGroup>
      ))}
      <div className="flex flex-col gap-2">
        <p className="text-small text-muted-foreground">{t("pages.simple.shortcuts.how")}</p>
        <ResetTab
          show={settings !== null && !shortcutActions.every(isDefault)}
          label={t("shortcuts.resetAll")}
          onReset={resetAll}
        />
      </div>
    </PrefPage>
  );
}
