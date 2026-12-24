import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SessionTabStrip, type SessionTabItem } from "@thock/chat/features/chat/components/SessionTabStrip";
import { TabStripContextMenu } from "@thock/chat/features/chat/components/TabStripContextMenu";

vi.mock("react-i18next", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-i18next")>();
  // Partial mock: the tab strip's new menu pulls in lib/i18n indirectly (via
  // the split store), which needs the real initReactI18next to initialize.
  return { ...actual, useTranslation: () => ({ t: (key: string) => key }) };
});
// jsdom gaps exercised by use-tab-strip-chrome's scroll-into-view effect.
globalThis.CSS ??= {} as typeof CSS;
CSS.escape ??= (value: string) => value;
Element.prototype.scrollIntoView ??= () => {};

const TABS: SessionTabItem[] = [
  { key: "a", label: "Alpha", streaming: false },
  { key: "b", label: "Beta", streaming: false },
];

let node: HTMLDivElement;
let root: Root;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  node = document.createElement("div");
  document.body.append(node);
  root = createRoot(node);
});

afterEach(async () => {
  await act(async () => root.unmount());
  node.remove();
});

function menuItems(): string[] {
  return [...document.body.querySelectorAll<HTMLElement>('[role="menuitem"]')].map(
    (el) => el.textContent ?? "",
  );
}

async function render(extra: Partial<Parameters<typeof SessionTabStrip>[0]> = {}) {
  await act(async () => {
    root.render(
      <SessionTabStrip
        tabs={TABS}
        activeKey="a"
        onSelect={() => {}}
        onClose={() => {}}
        closeLabel="close"
        onNew={() => {}}
        {...extra}
      />,
    );
  });
}

/** The scroll container owns the blank area right of the "+" button. */
function scrollContainer(): HTMLElement {
  const el = node.querySelector<HTMLElement>(".overflow-x-auto");
  if (!el) throw new Error("scroll container not found");
  return el;
}

it("keeps tab right-click on the tab menu, without any new-tab menu", async () => {
  await render({ onCloseAll: () => {} });
  const tab = node.querySelector<HTMLElement>('[data-tab-key="b"]');
  if (!tab) throw new Error("tab not found");

  await act(async () => {
    tab.dispatchEvent(
      new MouseEvent("contextmenu", { bubbles: true, clientX: 40, clientY: 12 }),
    );
  });

  expect(menuItems()).not.toContain("chat.newSession");
  expect(menuItems()).not.toContain("chat.newBrowser");
});

it("offers no menu on blank-area right-click", async () => {
  await render();

  await act(async () => {
    scrollContainer().dispatchEvent(
      new MouseEvent("contextmenu", { bubbles: true, clientX: 300, clientY: 12 }),
    );
  });

  expect(menuItems()).toEqual([]);
});

it("marks a tab with a pending notice as unread, with its own accessible name", async () => {
  await render({
    tabs: [
      ...TABS,
      { key: "notes", label: "Release Notes", streaming: false, unread: "New version" },
    ],
  });

  // The unread notice does not borrow the session-activity green dot (different meaning and color).
  expect(node.querySelector('[data-tab-key="b"] [role="status"]')).toBeNull();
  const dot = node.querySelector('[data-tab-key="notes"] [role="status"]');
  expect(dot?.getAttribute("aria-label")).toBe("New version");
  expect(dot?.getAttribute("title")).toBe("New version");
  expect(dot?.className).toContain("bg-accent-500");
});
it("renders batch close and split options on session tab right-click", async () => {
  const onCloseInactive = vi.fn();
  const onCloseLeft = vi.fn();
  const onCloseRight = vi.fn();
  const onCloseAll = vi.fn();

  await render({
    tabs: [
      { key: "s1", label: "Session 1", streaming: false, session: { engine: "claude", sessionId: "1", workspacePath: "/w" } },
      { key: "s2", label: "Session 2", streaming: false, session: { engine: "claude", sessionId: "2", workspacePath: "/w" } },
      { key: "s3", label: "Session 3", streaming: false, session: { engine: "claude", sessionId: "3", workspacePath: "/w" } },
    ],
    onCloseInactive,
    onCloseLeft,
    onCloseRight,
    onCloseAll,
  });

  // Right-click middle session tab s2
  const tab = node.querySelector<HTMLElement>('[data-tab-key="s2"]');
  if (!tab) throw new Error("tab s2 not found");

  await act(async () => {
    tab.dispatchEvent(
      new MouseEvent("contextmenu", { bubbles: true, clientX: 100, clientY: 12 }),
    );
  });

  expect(menuItems()).toEqual([
    "chat.closeInactiveTabs",
    "chat.closeLeftTabs",
    "chat.closeRightTabs",
    "chat.closeAllTabs",
    "chat.splitRight",
    "chat.splitDown",
  ]);

  const items = [...document.body.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')];
  // Click close left
  await act(async () => items[1].click());
  expect(onCloseLeft).toHaveBeenCalledWith("s2");
});

it("renders file actions when right clicking a file tab", async () => {
  const onCloseAll = vi.fn();

  await render({
    tabs: [
      { key: "s1", label: "Session 1", streaming: false },
      { key: "file:/src/app.tsx", label: "app.tsx", title: "/src/app.tsx", streaming: false },
    ],
    onCloseAll,
    onCloseInactive: vi.fn(),
    onCloseLeft: vi.fn(),
    onCloseRight: vi.fn(),
  });

  const tab = node.querySelector<HTMLElement>('[data-tab-key="file:/src/app.tsx"]');
  if (!tab) throw new Error("file tab not found");

  await act(async () => {
    tab.dispatchEvent(
      new MouseEvent("contextmenu", { bubbles: true, clientX: 120, clientY: 12 }),
    );
  });

  const items = menuItems();
  expect(items).toContain("files.copyPath");
  expect(items).toContain("files.sendPathToComposer");
  expect(items.some((label) => label.startsWith("files.revealIn"))).toBe(true);
});

it("drops the tab menu when its target tab leaves the strip while the menu is open", async () => {
  // ⌘W is not among the context menu's close triggers: if the target tab is
  // closed while the menu is open, the stale menu stays mounted and
  // "Close others / Split" would act on a tab that no longer exists.
  const SESSION_TABS: SessionTabItem[] = [
    { key: "s1", label: "Session 1", streaming: false, session: { engine: "claude", sessionId: "1", workspacePath: "/w" } },
    { key: "s2", label: "Session 2", streaming: false, session: { engine: "claude", sessionId: "2", workspacePath: "/w" } },
    { key: "s3", label: "Session 3", streaming: false, session: { engine: "claude", sessionId: "3", workspacePath: "/w" } },
  ];
  const onCloseInactive = vi.fn();
  const handlers = { onCloseInactive, onCloseLeft: vi.fn(), onCloseRight: vi.fn(), onCloseAll: vi.fn() };
  await render({ tabs: SESSION_TABS, ...handlers });

  const tab = node.querySelector<HTMLElement>('[data-tab-key="s2"]');
  if (!tab) throw new Error("tab s2 not found");
  await act(async () => {
    tab.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: 100, clientY: 12 }));
  });
  expect(menuItems()).toContain("chat.closeInactiveTabs");

  await render({ tabs: [SESSION_TABS[0], SESSION_TABS[2]], ...handlers });
  expect(menuItems()).toEqual([]);

  // The state is cleared, not just hidden: reopening the same tab does not revive the old menu.
  await render({ tabs: SESSION_TABS, ...handlers });
  expect(menuItems()).toEqual([]);
  expect(onCloseInactive).not.toHaveBeenCalled();
});

it("disables Close Others when the menu target is not among the tabs", async () => {
  await act(async () => {
    root.render(
      <TabStripContextMenu
        menu={{ x: 10, y: 10, tab: { key: "gone", label: "Gone", streaming: false } }}
        tabs={TABS}
        onCloseInactive={vi.fn()}
        onCloseLeft={vi.fn()}
        onCloseRight={vi.fn()}
        onDismiss={() => {}}
      />,
    );
  });
  const disabled = Object.fromEntries(
    [...document.body.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].map((el) => [
      el.textContent,
      el.getAttribute("aria-disabled") === "true",
    ]),
  );
  expect(disabled).toEqual({
    "chat.closeInactiveTabs": true,
    "chat.closeLeftTabs": true,
    "chat.closeRightTabs": true,
  });
});
