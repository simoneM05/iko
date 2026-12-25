import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { emitTo, listen } from "@tauri-apps/api/event";
import { useChatStore, sessionKey } from "@thock/chat/features/chat/store";
import {
  focusAppWindow,
  getSessionDisplayTitle,
  navigateToSession,
} from "@thock/chat/features/chat/notifications";
import { isWatchedElsewhere } from "@thock/chat/features/chat/store/watched";
import { isWeb } from "@thock/ipc/platform";
import { ActivityTracker } from "./activity";
import { companionState, loadCompanions, subscribeCompanions, updatePrefs, useCompanions } from "./companion-store";
import { ACTION_EVENT, buildView, READY_EVENT, VIEW_EVENT, type OverlayAction } from "./overlay-view";
import { answerPermission, permissionAsk } from "./permission";

/** Label of the overlay window (companion_overlay.rs). */
const OVERLAY = "companion";
/** Streaming changes the store many times a second; the card changes a few. */
const PUBLISH_MS = 120;

function isWatching(key: string): boolean {
  if (document.hidden || !document.hasFocus()) return false;
  const { active } = useChatStore.getState();
  const activeKey = active ? sessionKey(active.engine, active.sessionId, active.workspacePath) : null;
  return key === activeKey || isWatchedElsewhere(key);
}

/** Main window side of the companion: tells the overlay what to show and does
 *  what is clicked on it. While the companion is off it only holds the setting. */
export function CompanionRuntime() {
  return isWeb ? null : <Loader />;
}

function Loader() {
  const { prefs } = useCompanions();
  useEffect(() => void loadCompanions(), []);
  return prefs.enabled ? <Publisher /> : null;
}

function Publisher() {
  const { t, i18n } = useTranslation();
  useEffect(() => {
    const tracker = new ActivityTracker();
    let disposed = false;
    let ready = false;
    let soon = 0;
    let later = 0;
    let sent = "";

    const publish = () => {
      window.clearTimeout(soon);
      soon = 0;
      if (disposed) return;
      const now = Date.now();
      const chat = useChatStore.getState();
      const activities = tracker.update(chat, now, isWatching);
      window.clearTimeout(later);
      const next = tracker.nextChange();
      if (next !== null) later = window.setTimeout(publish, Math.max(50, next - now + 10));
      if (!ready) return;
      const companions = companionState();
      const messagesOf = (key: string) => chat.bySession[key]?.messages ?? [];
      const view = buildView({
        prefs: companions.prefs,
        activities,
        titleOf: getSessionDisplayTitle,
        messagesOf,
        errorOf: (key) => chat.bySession[key]?.error ?? null,
        askOf: (key) => permissionAsk(key, messagesOf(key)),
        t,
      });
      const text = JSON.stringify(view);
      if (text === sent) return;
      sent = text;
      void emitTo(OVERLAY, VIEW_EVENT, view).catch((error) => {
        sent = "";
        console.warn("[companion] the overlay did not get its view", error);
      });
    };
    const publishSoon = () => {
      if (!soon) soon = window.setTimeout(publish, PUBLISH_MS);
    };

    const act = (action: OverlayAction) => {
      if (action.kind === "answer") {
        // The card may be a moment old: the setting counts as it is now.
        if (companionState().prefs.answer) void answerPermission(action.ask, action.decision);
        return;
      }
      if (action.kind === "kill") {
        void updatePrefs({ enabled: false });
        return;
      }
      void focusAppWindow();
      if (action.chat === null) return;
      navigateToSession(action.chat);
      tracker.acknowledge(action.chat);
      publishSoon();
    };

    const unlisten = [
      // The overlay page has just loaded, maybe again: it knows nothing yet.
      listen(READY_EVENT, () => {
        ready = true;
        sent = "";
        publish();
      }),
      listen<OverlayAction>(ACTION_EVENT, ({ payload }) => act(payload)),
    ];
    const unsubscribe = [useChatStore.subscribe(publishSoon), subscribeCompanions(publishSoon)];
    window.addEventListener("focus", publishSoon);
    window.addEventListener("blur", publishSoon);
    // An overlay that was already open (this window reloaded) announces itself
    // again when asked.
    void Promise.all(unlisten).then(() => emitTo(OVERLAY, VIEW_EVENT, null)).catch(() => {});
    publish();
    return () => {
      disposed = true;
      window.clearTimeout(soon);
      window.clearTimeout(later);
      window.removeEventListener("focus", publishSoon);
      window.removeEventListener("blur", publishSoon);
      for (const stop of unsubscribe) stop();
      for (const pending of unlisten) void pending.then((stop) => stop()).catch(() => {});
    };
    // A new language rewrites the card.
  }, [t, i18n.language]);
  return null;
}
