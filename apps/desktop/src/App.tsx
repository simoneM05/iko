import { lazy, Suspense, useEffect, useState, type ReactNode } from "react";
import { LazyMotion, domAnimation } from "motion/react";
import { HashRouter, Route, Routes } from "react-router-dom";
import ChatPage from "@thock/chat/features/chat/ChatPage";
import { AppStatusBar } from "@/components/application/app-status-bar/app-status-bar";
import { CommandPalette } from "@thock/chat/features/commands/CommandPalette";
import {
  applyAppearance,
  bindSystemThemeSync,
  bindThemeChangePersistence,
} from "@thock/themes/theme";
import { announceReleaseAfterUpgrade } from "@/features/update/upgrade-announcement";
import { UpdateNotice } from "@/features/update/UpdateNotice";
import { UpdateProgressOverlay } from "@/features/update/UpdateProgressOverlay";
import { CredentialConsentDialogHost, GrantAccessDialogHost } from "@/components/dialog-hosts";
import { McpProbeConfirmHost } from "@thock/mcp/features/mcp/McpProbeConfirmHost";
import { CloseConfirmDialogHost } from "@/components/dialog-hosts";
import { ArtifactPublishDialog } from "@thock/files/features/files/ArtifactPublishDialog";
import { installCloseConfirm } from "@thock/ipc/close-confirm";
import { startShortcutRuntime } from "@thock/workbench/features/shortcuts/runtime";
import { ShortcutsGuideModal } from "@thock/settings/features/shortcuts/ShortcutsGuideModal";
import CompanionOverlayApp from "@thock/pet/features/companion/CompanionOverlayApp";
import { CompanionRuntime } from "@thock/pet/features/companion/CompanionRuntime";
import i18n, { normalizeLanguagePreference, resolveLanguage } from "@thock/i18n";
import { ipc } from "@thock/ipc";
import { isWeb } from "@thock/ipc/platform";
import { listen } from "@thock/ipc/transport";
import { startMcpServerRequests } from "@/features/mcp-server/desktop-requests";
import { followPublishedPages } from "@/features/mcp-server/published-pages";
import { AppControlOffer } from "@/features/mcp-server/AppControlOffer";
import { readStoredBool } from "@thock/ipc/storage";
import { WEB_ACCESS_AUTO_START_KEY } from "@thock/settings/features/settings/web-access-keys";
import { NativeTitleTooltip } from "@thock/ui/components/base/tooltip/native-title-tooltip";
import { AppShell } from "@/shell/AppShell";
import { readUiMode } from "@/shell/layout-state";
import { TasksWindow } from "@/features/tasks/TasksWindow";
import { startTray } from "@thock/workbench/features/tray/tray";
import { windowKind } from "@/window-kind";

// New three-zone shell (refactor/ui-rewrite); localStorage "thock.ui" =
// "classic" mounts the old ChatPage while the new UI is being completed.
const UI_MODE = readUiMode();

// Settings is a rare route; load it on demand so startup ships less JS.
// Warm the chunk shortly after startup so the first click has no fetch gap.
const loadSettingsPage = () => import("@thock/settings/features/settings/SettingsPage");
const SettingsPage = lazy(loadSettingsPage);

export default function App() {
  const [kind, setKind] = useState(windowKind);
  useEffect(() => {
    const update = () => setKind(windowKind());
    window.addEventListener("hashchange", update);
    return () => window.removeEventListener("hashchange", update);
  }, []);
  return (
    <>
      {kind === "main" ? <MainApp /> : <SmallWindow>{kind === "companion" ? <CompanionOverlayApp /> : <TasksWindow />}</SmallWindow>}
      <NativeTitleTooltip />
    </>
  );
}

/** The companion's window and the one of the computer's bar. Theme and language
 *  are chosen in the main window: here they are only followed, without a word to
 *  the native windows. */
function SmallWindow({ children }: { children: ReactNode }) {
  useEffect(() => {
    const follow = () =>
      void ipc
        .refreshAppSettings()
        .then((settings) => {
          applyAppearance(settings, { syncNative: false });
          return i18n.changeLanguage(resolveLanguage(normalizeLanguagePreference(settings.language)));
        })
        .catch(() => {});
    const saved = listen("settings://changed", follow);
    const system = window.matchMedia("(prefers-color-scheme: dark)");
    system.addEventListener("change", follow);
    return () => {
      system.removeEventListener("change", follow);
      void saved.then((stop) => stop()).catch(() => {});
    };
  }, []);
  return children;
}

function MainApp() {
  // Startup theme/language init lives in bootstrap.tsx; only the
  // theme-change listeners (with their own cleanup) are registered here.
  useEffect(() => bindThemeChangePersistence(), []);
  // bindSystemThemeSync keeps a "system" theme following OS color-scheme
  // flips app-wide — this used to live in the settings page, where it only
  // worked while Settings was open.
  useEffect(() => bindSystemThemeSync(), []);
  // Prefetch the settings chunk once startup work has settled.
  useEffect(() => {
    const id = setTimeout(() => void loadSettingsPage(), 2000);
    return () => clearTimeout(id);
  }, []);
  // Intercept the window close button so quitting needs a confirmation.
  useEffect(() => installCloseConfirm(), []);
  // Global keyboard-shortcut runtime: one dispatcher handler binding the
  // configured keys to registered action handlers / palette commands.
  useEffect(() => startShortcutRuntime(), []);
  // Settings → MCP server: the backend hands worktree and session requests to this
  // window only; the LAN web client never receives them.
  useEffect(() => (isWeb ? undefined : startMcpServerRequests()), []);
  useEffect(() => (isWeb ? undefined : followPublishedPages()), []);
  // The icon in the computer's bar, if the user added it.
  useEffect(() => (isWeb ? undefined : startTray()), []);
  // First launch after an upgrade: if the version really moved forward, open this
  // release's notes as a center tab ("New version" badge until the user closes the tab; each version is announced once, see upgrade-announcement.ts).
  useEffect(() => {
    void announceReleaseAfterUpgrade();
  }, []);
  // LAN web access autostart: starts the LAN bridge on launch when enabled in
  // settings. The persisted app setting is the source of truth (the backend
  // setup hook reads the same flag); the localStorage key is only a fallback
  // cache for when the settings read fails.
  useEffect(() => {
    if (isWeb) return;
    void ipc
      .getAppSettings()
      .then((s) => {
        const enabled =
          typeof s.webAccessAutoStart === "boolean"
            ? s.webAccessAutoStart
            : readStoredBool(WEB_ACCESS_AUTO_START_KEY, false);
        if (!enabled) return;
        void ipc.webAccessStatus().then((status) => {
          if (!status) {
            void ipc.webAccessStart().catch(() => {});
          }
        });
      })
      .catch(() => {
        if (!readStoredBool(WEB_ACCESS_AUTO_START_KEY, false)) return;
        void ipc.webAccessStatus().then((status) => {
          if (!status) {
            void ipc.webAccessStart().catch(() => {});
          }
        });
      });
  }, []);

  return (
    <LazyMotion features={domAnimation}>
      <HashRouter>
        {/* ChatPage stays mounted on every route; /settings only adds the
            modal overlay on top, so opening/closing settings never rebuilds
            the chat tree. */}
        {UI_MODE === "new" ? <AppShell /> : <ChatPage statusBar={<AppStatusBar />} />}
        {/* ⌘K command palette (plan §4.2 #9); a pure projection of
            commandRegistry, mounted once for the whole app. */}
        <CommandPalette />
        <Routes>
          <Route
            path="/settings"
            element={
              <Suspense fallback={null}>
                <SettingsPage />
              </Suspense>
            }
          />
        </Routes>
      </HashRouter>
      <GrantAccessDialogHost />
      <CredentialConsentDialogHost />
      <ArtifactPublishDialog />
      <McpProbeConfirmHost />
      <CloseConfirmDialogHost />
      <ShortcutsGuideModal />
      <CompanionRuntime />
      {/* Asked once; the classic page has no panels to open things in. */}
      {!isWeb && UI_MODE === "new" && <AppControlOffer />}
      {/* "Version X is available" from the startup check (#121), and the update
          at work over the window once "Update and restart" is clicked; desktop only. */}
      {!isWeb && <UpdateNotice />}
      {!isWeb && <UpdateProgressOverlay />}
    </LazyMotion>
  );
}
