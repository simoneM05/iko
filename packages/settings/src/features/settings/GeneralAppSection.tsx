import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { ipc } from "@thock/ipc";
import { errorText } from "@thock/ipc/errors";
import { isWeb } from "@thock/ipc/platform";
import { normalizeLanguagePreference } from "@thock/i18n";
import { SettingsRow } from "@thock/ui/components/application/settings/settings-rows";
import { PILL } from "@thock/ui/components/application/settings/page-kit";
import { setUiPref, useUiPrefs, type UiPrefs } from "@thock/ui/kit/ui-prefs";
import { webPagesOpenHere } from "@thock/workbench/features/site/web-page";
import { setTray, useTrayAvailable } from "@thock/workbench/features/tray/tray";
import { ConfirmButton } from "./ConfirmButton";
import { FileTreeHideIgnoredRow } from "./FileTreeHideIgnoredRow";
import { GithubAvatarsRow } from "./GithubAvatarsRow";
import { PrefCard, PrefGroup, PrefPage, SegmentRow, SelectRow, SwitchRow } from "./pref-rows";
import { exportSettings, importSettings, resetSettings } from "./settings-transfer";
import { useAppSettings } from "./use-app-settings";

const THREADS = [5, 10, 20, 30, 50];
/** "All": more chats than any project shows. */
const ALL_THREADS = 1000;

/** General › App: language, startup, files, and the settings themselves. */
export function GeneralAppSection() {
  const { t } = useTranslation();
  // A loaded or reset file changes everything at once: read it all again.
  const [round, setRound] = useState(0);
  const [note, setNote] = useState<string | null>(null);
  return (
    <GeneralAppRows
      key={round}
      note={note}
      onReplaced={(key) => {
        setNote(t(key));
        setRound((value) => value + 1);
      }}
    />
  );
}

function GeneralAppRows({ note, onReplaced }: { note: string | null; onReplaced: (key: string) => void }) {
  const { t } = useTranslation();
  const app = useAppSettings();
  const prefs = useUiPrefs();
  const { settings } = app;
  if (!settings) return <PrefPage error={app.error}>{null}</PrefPage>;

  const threads = settings.sidebarThreadLimit;
  const steps = threads >= ALL_THREADS || THREADS.includes(threads) ? THREADS : [...THREADS, threads].sort((a, b) => a - b);

  return (
    <PrefPage error={app.error}>
      <PrefCard>
        <SelectRow
          anchor="language"
          label={t("prefs.app.language")}
          value={normalizeLanguagePreference(settings.language)}
          options={[
            { id: "system", label: t("prefs.asSystem") },
            { id: "it", label: "Italiano" },
            { id: "en", label: "English" },
          ]}
          onChange={app.onLanguageChange}
        />
        <SegmentRow
          anchor="clock"
          label={t("prefs.app.clock")}
          value={prefs.clock}
          options={[
            { id: "auto", label: t("prefs.asSystem") },
            { id: "24", label: t("prefs.app.clock24") },
            { id: "12", label: t("prefs.app.clock12") },
          ]}
          onChange={(clock) => setUiPref("clock", clock)}
        />
        <SelectRow
          anchor="sidebarThreadLimit"
          label={t("prefs.app.threads")}
          description={t("prefs.app.threadsDesc")}
          value={String(Math.min(threads, ALL_THREADS))}
          options={[
            ...steps.map((n) => ({ id: String(n), label: String(n) })),
            { id: String(ALL_THREADS), label: t("prefs.app.allThreads") },
          ]}
          onChange={(id) => app.onThreadLimitChange(Number(id))}
        />
        <SelectRow
          anchor="sidebarChatDays"
          label={t("prefs.app.chatDays")}
          description={t("prefs.app.chatDaysDesc")}
          value={String(prefs.sidebarChatDays)}
          options={[
            { id: "0", label: t("prefs.app.chatDaysAny") },
            ...[7, 30, 90].map((count) => ({ id: String(count), label: t("prefs.app.chatDaysLast", { count }) })),
          ]}
          onChange={(id) => setUiPref("sidebarChatDays", Number(id) as UiPrefs["sidebarChatDays"])}
        />
        <SegmentRow
          anchor="projectOrder"
          label={t("prefs.app.projectOrder")}
          description={t("prefs.app.projectOrderDesc")}
          value={prefs.projectOrder}
          options={[
            { id: "recent", label: t("prefs.app.projectOrderRecent") },
            { id: "manual", label: t("prefs.app.projectOrderManual") },
          ]}
          onChange={(order) => setUiPref("projectOrder", order)}
        />
        <GithubAvatarsRow />
      </PrefCard>

      <PrefGroup title={t("prefs.app.openClose")}>
        <PrefCard>
          <AutostartRow />
          <TrayRow />
          <SwitchRow
            anchor="reopenTabs"
            label={t("prefs.app.reopen")}
            description={t("prefs.app.reopenDesc")}
            isSelected={prefs.reopenTabs}
            onChange={(on) => setUiPref("reopenTabs", on)}
          />
        </PrefCard>
      </PrefGroup>

      <PrefGroup title={t("prefs.app.chatsFiles")}>
        <PrefCard>
          <SelectRow
            anchor="archiveAfterDays"
            label={t("prefs.app.archive")}
            description={t("prefs.app.archiveDesc")}
            value={String(prefs.archiveAfterDays)}
            options={[
              { id: "0", label: t("prefs.never") },
              ...[30, 90].map((count) => ({ id: String(count), label: t("prefs.app.archiveDays", { count }) })),
            ]}
            onChange={(id) => setUiPref("archiveAfterDays", Number(id) as UiPrefs["archiveAfterDays"])}
          />
          <SwitchRow
            anchor="confirmDelete"
            label={t("prefs.app.confirmDelete")}
            description={t("prefs.app.confirmDeleteDesc")}
            isSelected={prefs.confirmDelete}
            onChange={(on) => setUiPref("confirmDelete", on)}
          />
          {!isWeb && (
            <SegmentRow
              anchor="openFilesWith"
              label={t("prefs.app.openFiles")}
              description={t("prefs.app.openFilesDesc")}
              value={prefs.openFilesWith}
              options={[
                { id: "kitsubi", label: "Kitsubi" },
                { id: "vscode", label: "VS Code" },
                { id: "cursor", label: "Cursor" },
              ]}
              onChange={(id) => setUiPref("openFilesWith", id)}
            />
          )}
          <SwitchRow
            anchor="autoSaveFiles"
            label={t("prefs.app.autoSave")}
            description={t("prefs.app.autoSaveDesc")}
            isSelected={prefs.autoSaveFiles}
            onChange={(on) => setUiPref("autoSaveFiles", on)}
          />
          <FileTreeHideIgnoredRow />
          <TerminalRow
            path={settings.terminalShellPath}
            onChange={(terminalShellPath) => app.onPatch({ terminalShellPath })}
          />
          {webPagesOpenHere() && <BrowserCacheRow />}
        </PrefCard>
      </PrefGroup>

      <TransferRows note={note} onReplaced={onReplaced} />
    </PrefPage>
  );
}

/** Only where the system has a way to do it. */
function AutostartRow() {
  const { t } = useTranslation();
  const [on, setOn] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (isWeb) return;
    let live = true;
    ipc
      .autostartGet()
      .then((value) => {
        if (live) setOn(value);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);
  if (on === null) return null;
  return (
    <SwitchRow
      anchor="autostart"
      label={t("prefs.app.autostart")}
      description={error ?? undefined}
      isSelected={on}
      onChange={(next) => {
        setOn(next);
        setError(null);
        ipc.autostartSet(next).catch((e: unknown) => {
          setOn(!next);
          setError(errorText(e));
        });
      }}
    />
  );
}

/** Only where the Browser opens pages of the web, and so keeps copies of them. */
function BrowserCacheRow() {
  const { t } = useTranslation();
  const [state, setState] = useState<"idle" | "busy" | "done" | { error: string }>("idle");
  const said = typeof state === "object" ? state.error : t(state === "done" ? "prefs.app.browserCacheDone" : "prefs.app.browserCacheDesc");
  return (
    <SettingsRow anchor="browserCache" label={t("prefs.app.browserCache")} description={said}>
      <ConfirmButton
        label={t("prefs.app.browserCacheDo")}
        sure={t("prefs.app.browserCacheSure")}
        disabled={state === "busy"}
        onConfirm={() => {
          setState("busy");
          ipc.siteViewClearCache().then(
            () => setState("done"),
            (e: unknown) => setState({ error: errorText(e) }),
          );
        }}
      />
      <span aria-live="polite" className="sr-only">{state === "idle" || state === "busy" ? "" : said}</span>
    </SettingsRow>
  );
}

/** Only where the desktop has a place for the icon. */
function TrayRow() {
  const { t } = useTranslation();
  const available = useTrayAvailable();
  const { trayIcon } = useUiPrefs();
  const [error, setError] = useState<string | null>(null);
  if (!available) return null;
  return (
    <SwitchRow
      anchor="trayIcon"
      label={t("prefs.app.tray")}
      description={error ?? t("prefs.app.trayDesc")}
      isSelected={trayIcon === "on"}
      onChange={(next) => {
        setError(null);
        setTray(next).catch((e: unknown) => setError(errorText(e)));
      }}
    />
  );
}

/** Shells found on the computer that runs Kitsubi; the stored one stays listed
 *  even when it is not one of the usual. */
function TerminalRow({ path, onChange }: { path: string | null; onChange: (path: string | null) => void }) {
  const { t } = useTranslation();
  const [shells, setShells] = useState<{ name: string; path: string }[]>([]);
  useEffect(() => {
    let live = true;
    ipc
      .terminalShells()
      .then((found) => {
        if (live) setShells(found);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);
  const known = !path || shells.some((shell) => shell.path === path);
  return (
    <SelectRow
      anchor="terminalShell"
      label={t("prefs.app.terminal")}
      value={path ?? ""}
      options={[
        { id: "", label: t("prefs.app.terminalSystem") },
        ...shells.map((shell) => ({ id: shell.path, label: shell.name })),
        ...(known ? [] : [{ id: path, label: path }]),
      ]}
      onChange={(id) => onChange(id || null)}
    />
  );
}

function TransferRows({ note, onReplaced }: { note: string | null; onReplaced: (key: string) => void }) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; failed: boolean } | null>(
    note ? { text: note, failed: false } : null,
  );
  const run = (work: () => Promise<void>) => {
    setBusy(true);
    setMessage(null);
    work()
      .catch((e: unknown) => {
        const text = errorText(e);
        setMessage({ text: text.includes("settings_file") ? t("prefs.app.badFile") : text, failed: true });
      })
      .finally(() => setBusy(false));
  };
  return (
    <PrefGroup title={t("prefs.app.yours")}>
      <PrefCard>
        <SettingsRow
          anchor="moveSettings"
          label={t("prefs.app.move")}
          description={t("prefs.app.moveDesc")}
        >
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              className={PILL}
              disabled={busy}
              onClick={() =>
                run(async () => {
                  if ((await exportSettings(t("prefs.app.save"))) !== "cancelled") setMessage({ text: t("prefs.app.saved"), failed: false });
                })
              }
            >
              {t("prefs.app.save")}
            </button>
            {/* The browser cannot read a file of the computer that runs Kitsubi. */}
            {!isWeb && (
              <button
                type="button"
                className={PILL}
                disabled={busy}
                onClick={() =>
                  run(async () => {
                    if (await importSettings(t("prefs.app.load"))) onReplaced("prefs.app.loaded");
                  })
                }
              >
                {t("prefs.app.load")}
              </button>
            )}
          </div>
        </SettingsRow>
        <SettingsRow
          anchor="resetSettings"
          label={t("prefs.app.reset")}
          description={t("prefs.app.resetDesc")}
        >
          <ConfirmButton
            label={t("prefs.app.resetDo")}
            sure={t("prefs.app.resetSure")}
            disabled={busy}
            onConfirm={() =>
              run(async () => {
                await resetSettings();
                onReplaced("prefs.app.resetDone");
              })
            }
          />
        </SettingsRow>
      </PrefCard>
      <p role={message?.failed ? "alert" : "status"} className={message?.failed ? "text-ui text-error" : "text-ui text-fg-2 empty:hidden"}>
        {message?.text}
      </p>
    </PrefGroup>
  );
}
