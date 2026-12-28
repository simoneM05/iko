import { afterEach, describe, it, expect, vi, beforeEach } from "vitest";
import {
  formatNotificationBody,
  getNotificationPreferences,
  updateCachedNotificationPreferences,
  sendOSNotification,
  notifyTurnComplete,
  notifyInterrupted,
  notifyTurnError,
  notifyQuestion,
  notifyPlanReview,
  notifyPermissionRequest,
  focusAppWindow,
  getSessionDisplayTitle,
} from "@thock/chat/features/chat/notifications";
import { invoke } from "@tauri-apps/api/core";
import { removeActive } from "@tauri-apps/plugin-notification";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { useChatStore } from "@thock/chat/features/chat/store";
import { playNoticeSound } from "@thock/chat/features/chat/notice-sound";
import { resetUiPrefsCache, setUiPref } from "@thock/ui/kit/ui-prefs";
import i18n from "@thock/i18n";

// Shared across `vi.resetModules()`: the mock factories re-run for a fresh
// module registry but keep pointing at these objects.
const h = vi.hoisted(() => ({
  win: {
    label: "main",
    unminimize: vi.fn(async () => {}),
    setFocus: vi.fn(async () => {}),
    isFocused: vi.fn(async () => false),
    isMinimized: vi.fn(async () => false),
  },
  isWindows: false,
  store: {} as Record<string, unknown>,
  followers: [] as ((state: unknown, before: unknown) => void)[],
  dismissCenterSurfaces: vi.fn(),
}));

vi.mock("@thock/workbench/features/chat/center-surfaces", () => ({
  dismissCenterSurfaces: h.dismissCenterSurfaces,
  // The split store pulls in the files store, which registers its surface on import.
  registerCenterSurface: () => {},
}));

vi.mock("@thock/ipc/platform", () => ({
  isWeb: false,
  get IS_WINDOWS() { return h.isWindows; },
}));

vi.mock("@thock/chat/features/chat/notice-sound", () => ({ playNoticeSound: vi.fn() }));

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async () => undefined),
}));

vi.mock("@tauri-apps/plugin-notification", () => ({
  isPermissionGranted: vi.fn(async () => true),
  requestPermission: vi.fn(async () => "granted"),
  removeActive: vi.fn(async () => {}),
  onAction: vi.fn(async () => () => {}),
}));

vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: vi.fn(() => h.win),
}));

vi.mock("@thock/ipc", () => ({
  ipc: {
    getAppSettings: vi.fn(async () => ({
      notificationsEnabled: true,
      notifyOnCompletion: true,
      notifyOnQuestion: true,
      notifyWhenUnfocusedOnly: true,
    })),
  },
}));

vi.mock("@thock/chat/features/chat/store", async () => ({
  // The real key shape (`engine/sessionId`, `new:engine:workspace` while
  // pending): title and click routing both match tabs and sessions by it.
  sessionKey: (await vi.importActual<typeof import("@thock/chat/features/chat/store/persistence")>(
    "@thock/chat/features/chat/store/persistence"
  )).sessionKey,
  useChatStore: {
    getState: vi.fn(() => h.store),
    subscribe: (follow: (state: unknown, before: unknown) => void) => void h.followers.push(follow),
  },
}));

const KEY = "codex/ses-1";

function resetStore() {
  h.store = {
    active: { engine: "codex", sessionId: "ses-1", workspacePath: "/workspace" },
    sessions: [
      { engine: "codex", sessionId: "ses-1", workspacePath: "/workspace", title: "Test session" },
    ],
    openTabs: [],
    unseen: {},
    bySession: {
      [KEY]: {
        messages: [{ role: "assistant", text: "Hi, the task is done!" }],
      },
    },
    selectSession: vi.fn(async () => {}),
    focusTab: vi.fn(),
  };
}

type PostedNotice = { id: number; title: string; body?: string; extra?: Record<string, unknown> };

/** What reached the plugin's `notify` command, in call order. */
function postedNotices(mock = vi.mocked(invoke)): PostedNotice[] {
  return mock.mock.calls
    .filter(([cmd]) => cmd === "plugin:notification|notify")
    .map(([, args]) => (args as { options: PostedNotice }).options);
}

describe("notifications", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    h.win.label = "main";
    h.isWindows = false;
    resetStore();
    updateCachedNotificationPreferences({
      notificationsEnabled: true,
      notificationSoundEnabled: null,
      notifyOnCompletion: true,
      notifyOnInterrupted: true,
      notifyOnError: true,
      notifyOnQuestion: true,
      notifyWhenUnfocusedOnly: false,
    });
  });

  describe("formatNotificationBody", () => {
    it("strips markdown code blocks and excess whitespace", () => {
      const input = "Here is the code:\n```js\nconsole.log(1);\n```\nDone!";
      const result = formatNotificationBody(input, 100);
      expect(result).toBe("Here is the code: Done!");
    });

    it("truncates long strings with ellipsis", () => {
      const input = "a".repeat(200);
      const result = formatNotificationBody(input, 50);
      expect(result.length).toBeLessThanOrEqual(53);
      expect(result.endsWith("...")).toBe(true);
    });

    it("cleans bold, italic, and backticks", () => {
      const input = "This is **bold** and `code` formatting";
      const result = formatNotificationBody(input, 100);
      expect(result).toBe("This is bold and code formatting");
    });

    it("falls back when stripping leaves nothing (code-block-only body)", () => {
      const result = formatNotificationBody("```js\nconsole.log(1);\n```", 100, "Default body");
      expect(result).toBe("Default body");
    });

    it("keeps the cleaned body when it is non-empty", () => {
      const result = formatNotificationBody("**Done**", 100, "Default body");
      expect(result).toBe("Done");
    });

    it("never cuts an emoji in half at the length limit", () => {
      // 😀 is two UTF-16 units. Half of it is a lone surrogate, which the
      // native side's JSON parser rejects, so the whole notice would be lost.
      const result = formatNotificationBody(`${"a".repeat(159)}😀😀`, 160);
      expect(result).toBe(`${"a".repeat(159)}😀...`);
      expect(result.isWellFormed()).toBe(true);
    });

    it("keeps a multi-code-point emoji whole at the length limit", () => {
      // A flag is two code points; a code-point cut would leave half of it.
      expect(formatNotificationBody(`${"a".repeat(159)}🇨🇳🇨🇳`, 160)).toBe(`${"a".repeat(159)}🇨🇳...`);
      const family = "👨‍👩‍👧";
      expect(formatNotificationBody(`${"a".repeat(159)}${family}b`, 160)).toBe(`${"a".repeat(159)}${family}...`);
    });
  });

  describe("preferences", () => {
    it("returns updated preferences correctly", async () => {
      updateCachedNotificationPreferences({
        notificationsEnabled: false,
        notifyOnCompletion: false,
      });
      const prefs = await getNotificationPreferences();
      expect(prefs.enabled).toBe(false);
      expect(prefs.onCompletion).toBe(false);
    });

    it("retries the IPC after a failed settings read instead of pinning defaults", async () => {
      // Static import cannot work here: the preference cache is module-level
      // state that starts unset only in a fresh registry, so this case must
      // load the module boundary anew. Both modules must also share the same
      // (re-created) ipc mock instance.
      vi.resetModules();
      const { ipc } = await import("@thock/ipc");
      const fresh = await import("@thock/chat/features/chat/notifications");

      vi.mocked(ipc.getAppSettings).mockRejectedValueOnce(new Error("ipc down"));
      const fallback = await fresh.getNotificationPreferences();
      expect(fallback.enabled).toBe(true);
      expect(fallback.unfocusedOnly).toBe(true);

      // The failure must not pin the defaults: the next call reaches the IPC
      // again (a cached `{}` would short-circuit and never call it twice).
      await fresh.getNotificationPreferences();
      expect(ipc.getAppSettings).toHaveBeenCalledTimes(2);
    });
  });

  describe("sendOSNotification", () => {
    it("posts through the plugin's notify command when enabled and allowed", async () => {
      await expect(sendOSNotification({ title: "Test Title", body: "Test Body" })).resolves.toBe(true);
      expect(postedNotices()).toEqual([
        { id: expect.any(Number), title: "Test Title", body: "Test Body", extra: undefined },
      ]);
    });

    it.each([
      { enabled: true, played: 1 },
      { enabled: false, played: 0 },
      { enabled: null, played: 0 },
    ])("plays the chosen sound only when enabled (%j)", async ({ enabled, played }) => {
      updateCachedNotificationPreferences({ notificationSoundEnabled: enabled });

      await expect(sendOSNotification({ title: "Test Title" })).resolves.toBe(true);
      // The sound is the app's own: the system is never asked for one.
      expect(postedNotices()).toEqual([
        { id: expect.any(Number), title: "Test Title", body: undefined, extra: undefined },
      ]);
      expect(playNoticeSound).toHaveBeenCalledTimes(played);
    });

    it("stays silent when the notice did not go out", async () => {
      updateCachedNotificationPreferences({ notificationSoundEnabled: true, notificationsEnabled: false });
      await expect(sendOSNotification({ title: "Test Title" })).resolves.toBe(false);
      expect(playNoticeSound).not.toHaveBeenCalled();
    });

    it("does not post when notifications are disabled", async () => {
      updateCachedNotificationPreferences({
        notificationsEnabled: false,
      });

      await sendOSNotification({
        title: "Test Title",
        body: "Test Body",
      });

      expect(postedNotices()).toHaveLength(0);
    });

    it("reports a failed native post instead of claiming success", async () => {
      // The plugin's own `sendNotification` returns void and leaves its invoke
      // uncaught, so a failure there could neither be reported nor kept off
      // the global crash screen. The command's rejection must land here.
      vi.mocked(invoke).mockRejectedValueOnce(new Error("notify failed"));
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      await expect(sendOSNotification({ title: "T", body: "B" })).resolves.toBe(false);
      expect(postedNotices()).toHaveLength(1);
      expect(warn).toHaveBeenCalled();
      warn.mockRestore();
    });
  });

  describe("when a notice goes out", () => {
    const forget = () => {
      localStorage.clear();
      resetUiPrefsCache();
    };
    beforeEach(forget);
    afterEach(() => {
      vi.useRealTimers();
      forget();
    });

    it("leaves quick replies out, never a turn that waits for the user", async () => {
      setUiPref("notifyMinSeconds", 30);
      await notifyTurnComplete(KEY, "quick", false, 5_000);
      expect(postedNotices()).toHaveLength(0);
      await notifyTurnComplete(KEY, "slow", false, 31_000);
      await notifyTurnComplete(KEY, "asks", true, 5_000);
      expect(postedNotices().map((notice) => notice.body)).toEqual(["slow", "asks"]);
    });

    it("is silent at night", async () => {
      vi.useFakeTimers({ now: new Date(2026, 0, 1, 23, 0) });
      setUiPref("notifyQuietHours", "22-8");
      await notifyTurnComplete(KEY, "done", false);
      expect(postedNotices()).toHaveLength(0);
    });

    it("asks once more while the request is still open", async () => {
      vi.useFakeTimers();
      setUiPref("notifyAgainAfter", 5);
      const pending = [{ role: "question", text: "Which?", question: { status: "pending" } }];
      h.store = { ...h.store, bySession: { [KEY]: { messages: pending } } };
      await notifyQuestion(KEY, "Which?");
      expect(postedNotices()).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(5 * 60_000);
      expect(postedNotices()).toHaveLength(2);
      await vi.advanceTimersByTimeAsync(60 * 60_000);
      expect(postedNotices()).toHaveLength(2);
    });

    it("does not ask again once answered", async () => {
      vi.useFakeTimers();
      setUiPref("notifyAgainAfter", 5);
      await notifyQuestion(KEY, "Which?");
      await vi.advanceTimersByTimeAsync(5 * 60_000);
      expect(postedNotices()).toHaveLength(1);
    });
  });

  describe("click handling", () => {
    it("installs the click listener only in the main window", async () => {
      // The companion overlay loads the same page and runs the same bootstrap; the
      // plugin hands every click to every listener, so a listener there would
      // pull the overlay to the front on each click.
      h.win.label = "companion";
      vi.resetModules();
      const plugin = await import("@tauri-apps/plugin-notification");
      const fresh = await import("@thock/chat/features/chat/notifications");
      fresh.initNotificationActions();
      expect(plugin.onAction).not.toHaveBeenCalled();
    });

    /** Post a notice for `sessionKey` through a fresh module, then click it. */
    async function clickPostedNotice(sessionKey: string) {
      vi.resetModules();
      const plugin = await import("@tauri-apps/plugin-notification");
      const core = await import("@tauri-apps/api/core");
      const fresh = await import("@thock/chat/features/chat/notifications");
      fresh.updateCachedNotificationPreferences({ notificationsEnabled: true });

      await fresh.sendOSNotification({ title: "T", sessionKey });
      expect(plugin.onAction).toHaveBeenCalledTimes(1);
      const [notice] = postedNotices(vi.mocked(core.invoke));
      const onClick = vi.mocked(plugin.onAction).mock.calls[0][0];
      onClick({ actionId: "tap", inputValue: null, notification: { id: notice.id } } as never);
    }

    it("routes a click on a posted notice back to its open tab", async () => {
      h.store.openTabs = [{ engine: "codex", sessionId: "ses-1", workspacePath: "/workspace" }];
      await clickPostedNotice(KEY);

      // Same entry the tab strip uses, so the tab keeps its own overrides.
      expect(h.store.focusTab).toHaveBeenCalledWith("codex", "ses-1", "/workspace");
      expect(h.store.selectSession).not.toHaveBeenCalled();
      // A file, diff or plugin page left open in the center would otherwise
      // keep covering the session the click switched to.
      const focusTab = h.store.focusTab as ReturnType<typeof vi.fn>;
      expect(h.dismissCenterSurfaces).toHaveBeenCalledTimes(1);
      expect(h.dismissCenterSurfaces.mock.invocationCallOrder[0]).toBeLessThan(
        focusTab.mock.invocationCallOrder[0],
      );
      // focusAppWindow awaits unminimize before it focuses.
      await vi.waitFor(() => expect(h.win.setFocus).toHaveBeenCalled());
    });

    it("focuses a pending tab (no session id yet) instead of opening a copy of it", async () => {
      // A first turn that fails before the CLI reports its id still notifies.
      // selectSession(engine, "") would add a second tab with sessionId "".
      h.store.openTabs = [{ engine: "claude", sessionId: null, workspacePath: "/ws" }];
      await clickPostedNotice("new:claude:/ws");

      expect(h.store.focusTab).toHaveBeenCalledWith("claude", null, "/ws");
      expect(h.store.selectSession).not.toHaveBeenCalled();
    });

    it("reopens a session whose tab was closed from the session list", async () => {
      h.store.openTabs = [];
      await clickPostedNotice(KEY);

      expect(h.store.selectSession).toHaveBeenCalledWith("codex", "ses-1", "/workspace");
      expect(h.store.focusTab).not.toHaveBeenCalled();
      expect(h.dismissCenterSurfaces).toHaveBeenCalledTimes(1);
    });

    it("leaves the center alone when the session is gone (deleted since)", async () => {
      h.store.openTabs = [];
      h.store.sessions = [];
      await clickPostedNotice(KEY);

      expect(h.dismissCenterSurfaces).not.toHaveBeenCalled();
      expect(h.store.focusTab).not.toHaveBeenCalled();
      expect(h.store.selectSession).not.toHaveBeenCalled();
      // The window still comes forward.
      await vi.waitFor(() => expect(h.win.setFocus).toHaveBeenCalled());
    });
  });

  describe("getSessionDisplayTitle", () => {
    it("titles a new chat that is not indexed yet like its tab does", () => {
      h.store.openTabs = [{ engine: "claude", sessionId: "3f2a9c1b-77aa", workspacePath: "/ws" }];
      expect(getSessionDisplayTitle("claude/3f2a9c1b-77aa")).toBe(i18n.t("chat.newChat"));
    });

    it("uses the indexed title for an open tab", () => {
      h.store.openTabs = [{ engine: "codex", sessionId: "ses-1", workspacePath: "/workspace" }];
      expect(getSessionDisplayTitle(KEY)).toBe("Test session");
    });

    it("titles a pending tab (no session id yet) as a new chat", () => {
      h.store.openTabs = [{ engine: "codex", sessionId: null, workspacePath: "/workspace" }];
      expect(getSessionDisplayTitle("new:codex:/workspace")).toBe(i18n.t("chat.newChat"));
    });

    it("prefers the custom title", () => {
      h.store.sessions = [
        { engine: "codex", sessionId: "ses-1", workspacePath: "/workspace", title: "Test session", customTitle: "My session" },
      ];
      expect(getSessionDisplayTitle(KEY)).toBe("My session");
    });
  });

  describe("notifyTurnComplete", () => {
    it("sends turn complete notification when onCompletion is true", async () => {
      await notifyTurnComplete(KEY, "Task completed successfully!");
      const [notice] = postedNotices();
      expect(notice.title).toContain("Test session");
    });

    it("suppresses notification when notifyOnCompletion is false", async () => {
      updateCachedNotificationPreferences({
        notifyOnCompletion: false,
      });
      await notifyTurnComplete(KEY, "Task completed successfully!");
      expect(postedNotices()).toHaveLength(0);
    });

    it("falls back to the generic body when the summary is only a code block", async () => {
      await notifyTurnComplete(KEY, "```js\nconsole.log(1);\n```");
      const [notice] = postedNotices();
      expect(notice.body).toBe("AI has finished replying, click to view");
    });

    it("skips the completed notice when the pending card's own notice went out", async () => {
      // Same batch: the card's notice is still in flight when done settles.
      const card = notifyPlanReview(KEY, "Plan A");
      const done = notifyTurnComplete(KEY, "Here is the plan", true);
      await Promise.all([card, done]);
      expect(postedNotices().map((n) => n.body)).toEqual(["Plan A"]);
    });

    it("still sends the completed notice when the card's notice was switched off", async () => {
      updateCachedNotificationPreferences({ notifyOnQuestion: false });
      const card = notifyQuestion(KEY, "Continue?");
      const done = notifyTurnComplete(KEY, "All done", true);
      await Promise.all([card, done]);
      expect(postedNotices().map((n) => n.body)).toEqual(["All done"]);
    });

    it("a grant notice raised mid-turn does not silence the completed notice", async () => {
      // A denial does not stop the turn: the CLI works around it and keeps
      // going, often for minutes, so the caller passes awaitsUser = false.
      await notifyPermissionRequest(KEY, "/etc/hosts");
      await notifyTurnComplete(KEY, "All done", false);
      expect(postedNotices().map((n) => n.body)).toEqual([
        i18n.t("chat.notifyPermissionBody", { path: "/etc/hosts" }),
        "All done",
      ]);
    });

    it("a grant card the turn ended on stands in for the completed notice", async () => {
      // Claude reports stdio denials only on its result line, right before
      // done: two notices at once for the same moment would be noise.
      const grant = notifyPermissionRequest(KEY, "", "Bash");
      const done = notifyTurnComplete(KEY, "All done", true);
      await Promise.all([grant, done]);
      expect(postedNotices().map((n) => n.body)).toEqual(["Bash"]);
    });

    it("an earlier turn's card notice does not silence a later turn", async () => {
      await notifyQuestion(KEY, "Continue?");
      await notifyTurnComplete(KEY, "First turn", false);
      await notifyTurnComplete(KEY, "Second turn", true);
      expect(postedNotices().map((n) => n.body)).toEqual(["Continue?", "First turn", "Second turn"]);
    });

    it("never rejects, even when composing the notice throws", async () => {
      // Engine events fire these without awaiting; an escaped rejection would
      // open the global crash screen.
      vi.mocked(useChatStore.getState).mockImplementationOnce(() => {
        throw new Error("store gone");
      });
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      await expect(notifyTurnComplete(KEY, "x")).resolves.toBeUndefined();
      warn.mockRestore();
    });
  });

  describe("notifyInterrupted", () => {
    it("sends interrupted notification when notifyOnInterrupted is true", async () => {
      await notifyInterrupted(KEY, "Connection dropped unexpectedly");
      const [notice] = postedNotices();
      expect(notice.title).toContain("Test session");
      expect(notice.body).toContain("Connection dropped unexpectedly");
    });

    it("suppresses notification when both notifyOnInterrupted and notifyOnError are false", async () => {
      updateCachedNotificationPreferences({
        notifyOnInterrupted: false,
        notifyOnError: false,
      });
      await notifyInterrupted(KEY, "stream disconnected");
      expect(postedNotices()).toHaveLength(0);
    });

    it("honours its own switch instead of detouring through the error notice", async () => {
      updateCachedNotificationPreferences({
        notifyOnInterrupted: false,
        notifyOnError: true,
      });
      await notifyInterrupted(KEY, "stream disconnected");
      expect(postedNotices()).toHaveLength(0);
    });
  });

  describe("notifyTurnError", () => {
    it("sends error notification when notifyOnError is true", async () => {
      await notifyTurnError(KEY, "Rate limit exceeded");
      const [notice] = postedNotices();
      expect(notice.title).toContain("Test session");
      expect(notice.body).toContain("Rate limit exceeded");
    });

    it("suppresses error notification when notifyOnError is false", async () => {
      updateCachedNotificationPreferences({
        notifyOnError: false,
      });
      await notifyTurnError(KEY, "Failed to connect");
      expect(postedNotices()).toHaveLength(0);
    });
  });

  describe("notifyQuestion", () => {
    it("sends question notification when notifyOnQuestion is true", async () => {
      await notifyQuestion(KEY, "Delete this file?");
      const [notice] = postedNotices();
      expect(notice.title).toContain("Test session");
      expect(notice.body).toContain("Delete this file?");
    });

    it("suppresses question notification when notifyOnQuestion is false", async () => {
      updateCachedNotificationPreferences({
        notifyOnQuestion: false,
      });
      await notifyQuestion(KEY, "Confirm delete?");
      expect(postedNotices()).toHaveLength(0);
    });
  });

  describe("a notice that waits for the user", () => {
    const change = (next: Record<string, unknown>) => {
      const before = h.store;
      h.store = { ...before, ...next };
      h.followers.forEach((follow) => follow(h.store, before));
    };
    const chat = (status: string, extra = {}) => ({ bySession: { [KEY]: { messages: [{ role: "question", question: { status } }], ...extra } } });
    const withdrawn = () => vi.mocked(removeActive).mock.calls.flatMap(([ids]) => ids.map((one) => one.id));

    it("says first what is needed, then the chat, with the choices", async () => {
      await notifyQuestion(KEY, "Which color?", ["Red", "Blue"]);
      expect(postedNotices()[0]).toMatchObject({ title: "Waiting for your answer · Test session", body: "Which color?\nRed · Blue" });
    });

    it("goes away once answered, not before", async () => {
      change(chat("pending"));
      await notifyQuestion(KEY, "Which color?");
      const [{ id }] = postedNotices();
      vi.mocked(removeActive).mockClear();
      change({ ...chat("pending"), unseen: { [KEY]: true } });
      // Opening the chat is not an answer.
      change({ unseen: {} });
      expect(withdrawn()).toEqual([]);
      change(chat("answered"));
      expect(withdrawn()).toEqual([id]);
    });

    it("a chat has one notice: a newer one takes its place", async () => {
      await notifyQuestion(KEY, "One?");
      vi.mocked(removeActive).mockClear();
      await notifyTurnError(KEY, "Broken");
      expect(withdrawn()).toEqual([postedNotices()[0].id]);
    });

    it("a reply that ends with a question is one, until read or answered", async () => {
      await notifyTurnComplete(KEY, "I looked at both.\n\nThey work. **Shall I delete the old one?**");
      const [notice] = postedNotices();
      expect(notice).toMatchObject({ title: "Waiting for your answer · Test session", body: "Shall I delete the old one?" });
      vi.mocked(removeActive).mockClear();
      change({ unseen: { [KEY]: true } });
      expect(withdrawn()).toEqual([]);
      change({ unseen: {} });
      expect(withdrawn()).toEqual([notice.id]);
    });
  });

  describe("notifyPlanReview", () => {
    it("sends plan review notification", async () => {
      await notifyPlanReview(KEY, "Implementation plan A");
      const [notice] = postedNotices();
      expect(notice.body).toContain("Implementation plan A");
    });
  });

  describe("notifyPermissionRequest", () => {
    it("sends permission request notification", async () => {
      await notifyPermissionRequest(KEY, "/src/sensitive");
      const [notice] = postedNotices();
      expect(notice.body).toContain("/src/sensitive");
    });

    it("describes a denial that names no directory by its own message", async () => {
      // e.g. a denied Bash call: there is no path for "access to directory {{path}}".
      await notifyPermissionRequest(KEY, "", "Claude requested permissions to use Bash");
      const [notice] = postedNotices();
      expect(notice.body).toBe("Claude requested permissions to use Bash");
    });

    it("falls back to a generic body when the denial carries no detail", async () => {
      await notifyPermissionRequest(KEY, "");
      const [notice] = postedNotices();
      expect(notice.body).toBe(i18n.t("chat.notifyPermissionBodyFallback"));
      expect(notice.body).not.toBe(i18n.t("chat.notifyPermissionBody", { path: "" }));
    });
  });

  describe("focusAppWindow", () => {
    it("unminimizes and sets focus on the window", async () => {
      await focusAppWindow();
      const win = getCurrentWindow();
      expect(win.unminimize).toHaveBeenCalled();
      expect(win.setFocus).toHaveBeenCalled();
    });
  });
});
