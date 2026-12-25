import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import i18n, {
  LANGUAGE_STORAGE_KEY,
  normalizeLanguagePreference,
  resolveLanguage,
} from "@thock/i18n";
import { ipc } from "@thock/ipc";
import { applyAppearance, readCachedAppearance } from "@thock/themes/theme";
import { applyFontPreferences, readCachedFontPreferences } from "@thock/workbench/features/settings/font";
import { hydrateFileTreePreferences } from "@thock/files/features/files/tree-preferences";
import { hydrateGithubAvatarPreference } from "@thock/chat/features/chat/github-avatar-preference";
import { initializePerformancePreference } from "@thock/ipc/performance-preference";
import { sessionKey, useChatStore } from "@thock/chat/features/chat/store";
import { getAppVersion } from "@thock/ipc/platform";
import { installTauriUnlistenGuard } from "@thock/ipc/tauri-unlisten-guard";
import {
  installGlobalCrashHandlers,
  setCrashAppVersion,
} from "@thock/ipc/crash";
import {
  initializeNotifications,
  updateCachedNotificationPreferences,
} from "@thock/chat/features/chat/notifications";
import { startAppPresence } from "@thock/chat/features/chat/app-presence";
import { preloadKatex } from "@thock/chat/features/chat/components/lazy-katex";
import { runStartupUpdateCheck } from "@thock/workbench/features/update/app-update";
import { AppCrashBoundary } from "./components/crash/AppCrashBoundary";
import { windowKind } from "./window-kind";

/**
 * Mount the app. Loaded from ./main only after the react-scan overlay (when
 * the settings switch is on) has instrumented React — this module (via App)
 * imports React, so it must never be pulled in statically by the entry.
 */
export function startApp() {
  // Tauri 2.11's generated unlisten script throws when the registration eval
  // for the id has not reached the webview yet (tauri#15799). Patch it before
  // any component/effect can tear a listener down.
  installTauriUnlistenGuard();

  const stopPerformanceMonitor = initializePerformancePreference(() => {
    const state = useChatStore.getState();
    const sessions = Object.values(state.bySession);
    const active = state.active;
    const messages = active ? state.bySession[sessionKey(active.engine, active.sessionId, active.workspacePath)]?.messages : undefined;
    let liveTextUnits = 0;
    let liveThinkingUnits = 0;
    for (const message of messages?.slice(-8) ?? []) {
      if (message.live && message.role === "assistant") liveTextUnits += message.text.length;
      if (message.live && message.role === "thinking") liveThinkingUnits += message.text.length;
    }
    return {
      sessions: sessions.length,
      messages: sessions.reduce((total, session) => total + session.messages.length, 0),
      streaming: sessions.reduce((total, session) => total + Number(session.streaming), 0),
      activeMessages: messages?.length ?? 0,
      liveTextUnits,
      liveThinkingUnits,
      timelineMounted: Number(Boolean(document.querySelector("[data-virtual-inner]"))),
      mountedProcessItems: document.querySelectorAll("[data-process-item-index]").length,
    };
  });
  if (import.meta.hot) import.meta.hot.dispose(stopPerformanceMonitor);

  // Capture uncaught errors / rejections and tag crash reports with the
  // running version. The boundary below renders what these record.
  installGlobalCrashHandlers();
  void getAppVersion().then(setCrashAppVersion);

  // Apply the locally cached theme synchronously, before first paint, so the
  // window never flashes the wrong color scheme while settings load. Paint
  // only: the cache holds a resolved dark/light, and pinning the native
  // window from it is what used to freeze "Follow system" to dark on Windows.
  // The cache also holds the Thock theme choices, so the themed tokens are
  // in place before first paint too.
  const cachedAppearance = readCachedAppearance();
  if (cachedAppearance) applyAppearance(cachedAppearance, { syncNative: false });
  // Same for the font preferences: set the root font variables before first
  // paint so custom UI/code fonts don't swap in visibly after settings load.
  applyFontPreferences(readCachedFontPreferences());

  // Kick off the authoritative settings fetch at module scope (shared cached
  // promise in ipc.ts); apply theme/language as soon as it resolves. Rendering
  // is not blocked on this.
  void ipc
    .getAppSettings()
    .then((settings) => {
      applyAppearance(settings);
      applyFontPreferences({
        fontFamily: settings.fontFamily,
        uiFontSize: settings.uiFontSize,
        contentFontSize: settings.contentFontSize,
        codeFontSize: settings.codeFontSize,
        uiFontWeight: settings.uiFontWeight,
        codeFontFamily: settings.codeFontFamily,
        fontFile: settings.fontFile,
        codeFontFile: settings.codeFontFile,
      });
      // A retired or unknown saved language (zh, ko, …) follows the system.
      const preference = normalizeLanguagePreference(settings.language);
      const language = resolveLanguage(preference);
      if (language !== i18n.language) {
        void i18n.changeLanguage(language);
      }
      try {
        localStorage.setItem(LANGUAGE_STORAGE_KEY, preference);
      } catch {
        // Storage unavailable: the next start resolves from the system again.
      }
      updateCachedNotificationPreferences(settings);
      void initializeNotifications();
      startAppPresence();
    })
    .catch(() => {});

  // Whether the file tree hides Git-ignored entries (Settings → General → Behavior), from the same cached settings promise.
  void hydrateFileTreePreferences();
  // Whether sidebar/tracker rows may ask for GitHub avatars (#69, off by default), same cached promise.
  void hydrateGithubAvatarPreference();

  ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
    <React.StrictMode>
      <AppCrashBoundary>
        <App />
      </AppCrashBoundary>
    </React.StrictMode>,
  );

  // The one update check per launch (#121): a single GET of the channel
  // manifest, in the background. It never blocks or fails the startup and
  // downloads nothing; a newer version only opens UpdateNotice. Not on the
  // web client, not on installs that cannot update themselves, no timer.
  // The other windows boot this same bundle: only the main one asks.
  if (windowKind() === "main") void runStartupUpdateCheck();

  // KaTeX is split out of the startup bundle (lazy-katex.ts). Warm it once
  // the first frames are done, so a reply with math rarely renders before the
  // typesetter is there.
  const warmKatex = () => preloadKatex();
  if (typeof requestIdleCallback === "function") {
    requestIdleCallback(warmKatex, { timeout: 5000 });
  } else {
    setTimeout(warmKatex, 2000);
  }
}
