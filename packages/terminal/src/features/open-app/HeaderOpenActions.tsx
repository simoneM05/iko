import { PlainButton } from "@thock/ui/components/base/buttons/plain-button";
import { ToolButton } from "@thock/ui/components/base/buttons/tool-button";
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { Dropdown, DropdownPopover, DropdownTrigger } from "@thock/ui/components/base/dropdown/dropdown";
import Ellipsis from "@thock/ui/icons/ellipsis";
import Play from "@thock/ui/icons/play";
import Plus from "@thock/ui/icons/plus";
import SquareTerminal from "@thock/ui/icons/square-terminal";
import Trash2 from "@thock/ui/icons/trash-2";
import { Button } from "@thock/ui/components/base/buttons/button";
import { Checkbox } from "@thock/ui/components/base/checkbox/checkbox";
import { Input } from "@thock/ui/components/base/input/input";
import { ModalShell } from "@thock/ui/components/dialogs";
import { isSheet } from "@thock/files/features/files/blank-sheet";
import { useFilesStore } from "@thock/files/features/files/store";
import { requestLaunchScriptEditor } from "../launch-script/launch-script";
import { useTerminalStore } from "../terminal/store";
import { pickFile } from "@thock/ipc/platform";
import { cx } from "@thock/ui/utils/cx";
import {
  LAUNCH_SCRIPT_ACTION_ID,
  OPEN_APP_ICONS,
  OPEN_APP_TARGETS,
  TERMINAL_ACTION_ID,
  extractCustomAppIcon,
  openCustomProgram,
  openPathInTarget,
  readCustomApps,
  readPinnedIds,
  readSelectedOpenAppId,
  resolveOpenAppPath,
  subscribePinnedIds,
  writeCustomApps,
  writePinnedIds,
  writeSelectedOpenAppId,
  type CustomApp,
  type OpenAppTarget,
} from "./open-app";

/**
 * Titlebar cluster migrated from the legacy MainHeader: pinned "open in"
 * targets, the terminal dock toggle, and the "More" menu holding every open
 * target plus the terminal row, each with a pin checkbox controlling header
 * visibility. The menu footer can add a custom program (executable path the
 * backend spawns directly), which then appears as a normal target row.
 */

const ICON_BUTTON_CLASSES = cx(
  "flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-lg outline-none transition-colors",
  "text-foreground-icon-secondary hover:bg-background-secondary-hover hover:text-foreground-icon-primary",
  "focus-visible:ring-2 focus-visible:ring-border-focus-ring",
);

/** Custom programs carry an OS icon data URL; presets use the catalog. */
function TargetIcon({ target }: { target: { id: string; label: string; icon?: string | null } }) {
  const src = target.icon ?? OPEN_APP_ICONS[target.id];
  if (src) {
    return <img src={src} alt="" aria-hidden className="size-4 shrink-0" />;
  }
  return (
    <span
      aria-hidden
      className="flex size-4 shrink-0 items-center justify-center rounded-[3px] bg-background-secondary-hover text-caption-1-semibold text-foreground-icon-primary"
    >
      {target.label.trim().charAt(0).toUpperCase() || "?"}
    </span>
  );
}

/**
 * Two-field "add a program" dialog: display name + executable path. The path
 * comes from the native file picker on desktop and free text on web.
 */
function AddProgramDialog({
  onAdd,
  onCancel,
}: {
  onAdd: (app: CustomApp) => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  const [label, setLabel] = useState("");
  const [path, setPath] = useState("");

  const pickExecutable = useCallback(() => {
    void pickFile(t("openApp.addProgram.pickExecutable"), []).then((picked) => {
      if (picked) setPath(picked);
    });
  }, [t]);

  const trimmedLabel = label.trim();
  const trimmedPath = path.trim();
  const canSubmit = trimmedLabel.length > 0 && trimmedPath.length > 0;

  const submit = useCallback(() => {
    if (!canSubmit) return;
    onAdd({
      // Suffix distinguishes custom ids from the preset catalog ids.
      id: `custom:${Date.now().toString(36)}:${trimmedPath}`,
      label: trimmedLabel,
      path: trimmedPath,
    });
  }, [canSubmit, onAdd, trimmedLabel, trimmedPath]);

  return (
    <ModalShell onClose={onCancel} label={t("openApp.addProgram.add")}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
        className="flex flex-col gap-3"
      >
        <Input
          autoFocus
          label={t("openApp.addProgram.name")}
          placeholder={t("openApp.addProgram.namePlaceholder")}
          value={label}
          onChange={setLabel}
          size="small"
        />
        <div className="flex items-end gap-2">
          <div className="min-w-0 flex-1">
            <Input
              label={t("openApp.addProgram.executable")}
              placeholder={t("openApp.addProgram.executablePlaceholder")}
              value={path}
              onChange={setPath}
              size="small"
            />
          </div>
          <Button variant="secondary" size="small" onClick={pickExecutable} type="button">
            {t("openApp.addProgram.browse")}
          </Button>
        </div>
        <div className="flex justify-end gap-2">
          <Button variant="secondary" size="small" onClick={onCancel}>
            {t("common.cancel")}
          </Button>
          <Button variant="primary" size="small" type="submit" disabled={!canSubmit}>
            {t("common.confirm")}
          </Button>
        </div>
      </form>
    </ModalShell>
  );
}

export function HeaderOpenActions({ workspacePath }: { workspacePath: string }) {
  const { t } = useTranslation();
  // Session tab keys are identities; external editors need their native source.
  // Finder still reveals the workspace folder.
  const activeFilePath = useFilesStore((s) => {
    const path = s.activeFilePath;
    if (!path || isSheet(path)) return null;
    const entry = s.fileStates[path];
    if (!entry?.session) return path.startsWith("session:") ? null : path;
    const target = entry.session;
    if (["dsh", "opencode", "agy"].includes(target.engine)) return null;
    return entry.sourcePath || null;
  });
  const terminalOpen = useTerminalStore((s) => s.open);
  const toggleTerminal = useTerminalStore((s) => s.toggle);
  const pinnedIds = useSyncExternalStore(subscribePinnedIds, readPinnedIds);
  const [selectedId, setSelectedId] = useState(readSelectedOpenAppId);
  const [customApps, setCustomApps] = useState<CustomApp[]>(readCustomApps);
  const [addDialogOpen, setAddDialogOpen] = useState(false);
  const [openError, setOpenError] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const closeMenu = () => setMenuOpen(false);

  const openTarget = useCallback(
    async (target: OpenAppTarget | CustomApp) => {
      const path = resolveOpenAppPath(target, { workspacePath, activeFilePath });
      setOpenError(null);
      try {
        if ("path" in target) {
          await openCustomProgram(path, target);
        } else {
          await openPathInTarget(path, target);
        }
      } catch (error) {
        setOpenError(
          t("openApp.openFailed", { target: target.label, message: String(error) }),
        );
      }
    },
    [workspacePath, activeFilePath, t],
  );

  const handleSelectTarget = useCallback(
    (target: OpenAppTarget | CustomApp) => {
      setSelectedId(target.id);
      writeSelectedOpenAppId(target.id);
      closeMenu();
      void openTarget(target);
    },
    [closeMenu, openTarget],
  );

  const togglePinned = useCallback(
    (id: string) => {
      writePinnedIds(
        pinnedIds.includes(id) ? pinnedIds.filter((p) => p !== id) : [...pinnedIds, id],
      );
    },
    [pinnedIds],
  );

  const addCustomApp = useCallback(
    (app: CustomApp) => {
      setCustomApps((prev) => {
        const next = [...prev, app];
        writeCustomApps(next);
        return next;
      });
      // New programs appear in the header right away, like the presets do by
      // default.
      if (!pinnedIds.includes(app.id)) writePinnedIds([...pinnedIds, app.id]);
      setAddDialogOpen(false);
    },
    [pinnedIds],
  );

  const removeCustomApp = useCallback((id: string) => {
    setCustomApps((prev) => {
      const next = prev.filter((app) => app.id !== id);
      writeCustomApps(next);
      return next;
    });
    // Drop the pin so the header stops referencing a program that is gone.
    writePinnedIds(pinnedIds.filter((p) => p !== id));
  }, [pinnedIds]);

  // Extract OS icons for programs that don't have one yet (once per entry;
  // a failed extraction persists `null` so it is not retried every mount).
  useEffect(() => {
    const pending = customApps.filter((app) => app.icon === undefined);
    if (pending.length === 0) return;
    let cancelled = false;
    void Promise.all(
      pending.map(async (app) => ({ id: app.id, icon: await extractCustomAppIcon(app) })),
    ).then((results) => {
      if (cancelled) return;
      const iconById = new Map(results.map((result) => [result.id, result.icon]));
      setCustomApps((prev) => {
        const next = prev.map((app) =>
          app.icon === undefined && iconById.has(app.id)
            ? { ...app, icon: iconById.get(app.id) ?? null }
            : app,
        );
        writeCustomApps(next);
        return next;
      });
    });
    return () => {
      cancelled = true;
    };
  }, [customApps]);

  // Set form of pinnedIds: lookups below run once per target per render.
  const pinnedIdSet = useMemo(() => new Set(pinnedIds), [pinnedIds]);

  const terminalPinned = pinnedIdSet.has(TERMINAL_ACTION_ID);
  const terminalLabel = t("openApp.terminal");
  const showInHeaderLabel = t("openApp.showInHeader");

  const renderTargetRow = (target: OpenAppTarget | CustomApp) => {
    const isCustom = "path" in target;
    return (
      <div
        key={target.id}
        className={cx(
          "flex items-center gap-1 rounded-2lg pr-1.5",
          target.id === selectedId && "bg-background-secondary-default",
          // External-app targets are desktop-only; mobile keeps the
          // terminal row below.
          "max-md:hidden",
        )}
      >
        <PlainButton
          onClick={() => handleSelectTarget(target)}
          className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 rounded-2lg p-2 text-left outline-none transition-colors hover:bg-background-primary-hover focus-visible:bg-background-primary-hover"
        >
          <TargetIcon target={target} />
          <span className="truncate text-body-medium text-text-primary">{target.label}</span>
        </PlainButton>
        {isCustom && (
          <ToolButton
            size="sm"
            title={t("openApp.removeProgram")}
            aria-label={t("openApp.removeProgram")}
            onClick={() => removeCustomApp(target.id)}
          >
            <Trash2 className="size-3.5" aria-hidden />
          </ToolButton>
        )}
        <Checkbox
          size="sm"
          isSelected={pinnedIdSet.has(target.id)}
          onChange={() => togglePinned(target.id)}
          aria-label={showInHeaderLabel}
        />
      </div>
    );
  };

  return (
    <div className="flex items-center gap-0.5 px-1.5">
      {openError && (
        <ModalShell onClose={() => setOpenError(null)} label={t("openApp.openFailedTitle")}>
          <p role="alert" className="break-words text-body-medium text-text-error-primary">
            {openError}
          </p>
          <div className="mt-4 flex justify-end">
            <Button size="small" onClick={() => setOpenError(null)}>
              {t("common.close")}
            </Button>
          </div>
        </ModalShell>
      )}
      {OPEN_APP_TARGETS.flatMap((target) => {
        if (!pinnedIdSet.has(target.id)) return [];
        return [
          <ToolButton
            key={target.id}
            title={t("openApp.openIn", { target: target.label })}
            aria-label={t("openApp.openIn", { target: target.label })}
            onClick={() => void openTarget(target)}
            className="max-md:hidden"
          >
            <img src={OPEN_APP_ICONS[target.id]} alt="" aria-hidden className="size-4" />
          </ToolButton>,
        ];
      })}
      {customApps.flatMap((app) => {
        if (!pinnedIdSet.has(app.id)) return [];
        return [
          <ToolButton
            key={app.id}
            title={t("openApp.openIn", { target: app.label })}
            aria-label={t("openApp.openIn", { target: app.label })}
            onClick={() => void openTarget(app)}
            className="max-md:hidden"
          >
            <TargetIcon target={app} />
          </ToolButton>,
        ];
      })}
      {terminalPinned && (
        <ToolButton
          title={terminalLabel}
          aria-label={terminalLabel}
          aria-pressed={terminalOpen}
          onClick={() => toggleTerminal(workspacePath)}
          active={terminalOpen}
        >
          <SquareTerminal className="size-4" aria-hidden />
        </ToolButton>
      )}
      <Dropdown isOpen={menuOpen} onOpenChange={setMenuOpen}>
        <DropdownTrigger
          aria-label={t("openApp.more")}
          className={ICON_BUTTON_CLASSES}
        >
          <Ellipsis className="size-4" aria-hidden />
        </DropdownTrigger>
        <DropdownPopover aria-label={t("openApp.more")} placement="bottom end" offset={6} className="w-[240px]">
            <div className="flex w-full flex-col gap-0.5">
              {OPEN_APP_TARGETS.map((target) => renderTargetRow(target))}
              {customApps.map((app) => renderTargetRow(app))}
              <div className="flex items-center gap-1 rounded-2lg pr-1.5">
                <PlainButton
                  onClick={() => {
                    toggleTerminal(workspacePath);
                    closeMenu();
                  }}
                  className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 rounded-2lg p-2 text-left outline-none transition-colors hover:bg-background-primary-hover focus-visible:bg-background-primary-hover"
                >
                  <SquareTerminal
                    className="size-4 shrink-0 text-foreground-icon-secondary"
                    aria-hidden
                  />
                  <span className="truncate text-body-medium text-text-primary">
                    {terminalLabel}
                  </span>
                </PlainButton>
                <Checkbox
                  size="sm"
                  isSelected={terminalPinned}
                  onChange={() => togglePinned(TERMINAL_ACTION_ID)}
                  aria-label={showInHeaderLabel}
                />
              </div>

              <div className="flex items-center gap-1 rounded-2lg pr-1.5">
                <PlainButton
                  onClick={() => {
                    requestLaunchScriptEditor();
                    closeMenu();
                  }}
                  className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 rounded-2lg p-2 text-left outline-none transition-colors hover:bg-background-primary-hover focus-visible:bg-background-primary-hover"
                >
                  <Play className="size-4 shrink-0 text-foreground-icon-secondary" aria-hidden />
                  <span className="truncate text-body-medium text-text-primary">
                    {t("launchScript.title")}
                  </span>
                </PlainButton>
                <Checkbox
                  size="sm"
                  isSelected={pinnedIdSet.has(LAUNCH_SCRIPT_ACTION_ID)}
                  onChange={() => togglePinned(LAUNCH_SCRIPT_ACTION_ID)}
                  aria-label={showInHeaderLabel}
                />
              </div>
              <div className="my-0.5 h-px bg-border-secondary" aria-hidden />
              <PlainButton
                onClick={() => {
                  setAddDialogOpen(true);
                  closeMenu();
                }}
                className="flex w-full cursor-pointer items-center gap-2.5 rounded-2lg p-2 text-left outline-none transition-colors hover:bg-background-primary-hover focus-visible:bg-background-primary-hover"
              >
                <Plus className="size-4 shrink-0 text-foreground-icon-secondary" aria-hidden />
                <span className="truncate text-body-medium text-text-primary">
                  {t("openApp.addProgram.add")}
                </span>
              </PlainButton>
            </div>
          </DropdownPopover>
      </Dropdown>
      {addDialogOpen && <AddProgramDialog onAdd={addCustomApp} onCancel={() => setAddDialogOpen(false)} />}
    </div>
  );
}
