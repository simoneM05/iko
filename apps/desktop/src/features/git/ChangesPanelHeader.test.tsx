import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  refresh: vi.fn<(workspacePath: string, force?: boolean) => Promise<void>>(),
  pull: vi.fn<(workspacePath: string) => Promise<void>>(),
  push: vi.fn<(workspacePath: string) => Promise<void>>(),
  fetch: vi.fn<(workspacePath: string) => Promise<void>>(),
  loadBranches: vi.fn<(workspacePath: string) => Promise<void>>(),
  checkout: vi.fn<(workspacePath: string, branch: string) => Promise<void>>(),
  errors: {} as Record<string, string | null>,
  notRepo: {} as Record<string, boolean>,
}));

vi.mock("@thock/git/features/git/store", () => ({
  useGitStore: {
    getState: () => ({
      refresh: mocks.refresh,
      pull: mocks.pull,
      push: mocks.push,
      fetch: mocks.fetch,
      loadBranches: mocks.loadBranches,
      checkout: mocks.checkout,
      errorByWorkspace: mocks.errors,
      notRepoByWorkspace: mocks.notRepo,
    }),
  },
}));

import "@thock/i18n";
import { ChangesPanelHeader } from "@thock/git/features/git/ChangesPanelHeader";
import { GitBar } from "@thock/git/features/git/GitBar";
import type { BranchInfo, GitStatus } from "@thock/ipc";

// React 18's act() requires this flag to be set by the test environment.
declare global {
  // eslint-disable-next-line no-var
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const WS = "/repo";

describe("ChangesPanelHeader refresh feedback", () => {
  let container: HTMLDivElement;
  let root: Root | null;

  beforeEach(() => {
    vi.useFakeTimers();
    mocks.refresh.mockReset();
    mocks.pull.mockReset();
    mocks.push.mockReset().mockResolvedValue(undefined);
    mocks.fetch.mockReset().mockResolvedValue(undefined);
    mocks.loadBranches.mockReset();
    mocks.loadBranches.mockResolvedValue(undefined);
    mocks.checkout.mockReset();
    mocks.checkout.mockResolvedValue(undefined);
    for (const key of Object.keys(mocks.errors)) delete mocks.errors[key];
    for (const key of Object.keys(mocks.notRepo)) delete mocks.notRepo[key];
    container = document.createElement("div");
    document.body.appendChild(container);
    root = null;
  });

  afterEach(async () => {
    if (root) {
      const current = root;
      await act(async () => current.unmount());
    }
    container.remove();
    vi.useRealTimers();
  });

  const onTabChange = vi.fn();

  async function render({ branches, status }: { branches?: BranchInfo[]; status?: Partial<GitStatus> } = {}) {
    const nextRoot = createRoot(container);
    root = nextRoot;
    const run = (_key: string, action: () => Promise<unknown>) => void action().catch(() => undefined);
    await act(async () => {
      nextRoot.render(<>
        <ChangesPanelHeader
          workspacePath={WS}
          notRepo={false}
          tab="changes"
          onTabChange={onTabChange}
          changeCount={3}
          pending={{}}
          error={null}
          run={run}
          onDismissError={() => undefined}
        />
        <GitBar
          workspacePath={WS}
          status={{ branch: "main", ahead: 0, behind: 0, staged: [], unstaged: [], untracked: [], ...status }}
          branches={branches}
          pending={{}}
          run={run}
          creatingBranch={false}
          onCreatingBranchChange={() => undefined}
        />
      </>);
    });
  }

  function moreButton() {
    return container.querySelector<HTMLButtonElement>('button[aria-label="More actions"]')!;
  }

  function menuItem(label: string) {
    return Array.from(document.body.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')).find(
      (item) => item.textContent === label,
    );
  }

  /** Refresh is a secondary action: it lives in the header's "…" menu. */
  function clickRefresh() {
    act(() => moreButton().click());
    const item = menuItem("Refresh");
    expect(item).toBeDefined();
    act(() => item!.click());
  }

  function visibleCheck() {
    // The check stays mounted and cross-fades; visibility is its classes.
    return container.querySelector(".lucide-check.opacity-100");
  }

  /** After the feedback cycle the "…" glyph is back on the menu button. */
  function arrowRestored() {
    return (
      moreButton().querySelector(".lucide-refresh-cw") === null &&
      moreButton().querySelector(".lucide-ellipsis") !== null
    );
  }

  function deferred() {
    let resolve!: () => void;
    const promise = new Promise<void>((r) => {
      resolve = r;
    });
    return { promise, resolve };
  }

  it("shows fetch, pull, push and a more menu; a number only when commits wait", async () => {
    await render({ status: { ahead: 2 } });
    const button = (label: string) => container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
    expect(button("Pull").textContent).toBe("Pull");
    expect(button("Push").textContent).toBe("Push2");
    await act(async () => button("Fetch").click());
    expect(mocks.fetch).toHaveBeenCalledWith(WS);
    // Refresh and the view toggle are in the menu.
    expect(button("Refresh")).toBeNull();
    act(() => moreButton().click());
    expect(menuItem("Refresh")).toBeDefined();
    // Nothing to discard, nothing to offer.
    expect(menuItem("Discard all")).toBeUndefined();
  });

  it("a branch that is not on the remote yet is published", async () => {
    await render({ status: { ahead: undefined, behind: undefined } });
    expect(container.querySelector('button[aria-label="Push"]')).toBeNull();
    await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Publish"]')!.click());
    expect(mocks.push).toHaveBeenCalledWith(WS);
  });

  it("its tabs say how many files changed and switch the panel", async () => {
    await render();
    const tabs = [...container.querySelectorAll<HTMLElement>("[role=tab]")];
    expect(tabs.map((tab) => tab.textContent)).toEqual(["Changes3", "History", "Stash"]);
    act(() => void tabs[1].dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 })));
    expect(onTabChange).toHaveBeenCalledWith("history");
  });

  it("checks out a remote branch picked from the search list", async () => {
    await render({ branches: [
      { name: "main", isRemote: false },
      { name: "origin/v1.0.9", isRemote: true },
    ] });

    const trigger = [...container.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("main"),
    )!;
    await act(async () => trigger.click());
    // The cached list is reloaded on every open (external checkouts).
    expect(mocks.loadBranches).toHaveBeenCalledWith(WS);

    // The popover portals to <body>, not the component container.
    const row = [...document.body.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("origin/v1.0.9"),
    )!;
    expect(row).toBeTruthy();
    // Remote-tracking rows carry the badge so `origin/x` is not read as a
    // local branch named `origin/x`.
    expect(row.textContent).toContain("Remote branch");

    await act(async () => row.click());
    expect(mocks.checkout).toHaveBeenCalledWith(WS, "origin/v1.0.9");
  });

  it("spins, flashes a check on success, then returns to the arrow", async () => {
    const pending = deferred();
    mocks.refresh.mockReturnValue(pending.promise);
    await render();

    clickRefresh();
    expect(container.querySelector(".animate-refresh-spin")).not.toBeNull();
    expect(visibleCheck()).toBeNull();

    // The swap waits out the rest of the ~600ms lap even when the refresh
    // resolves instantly, so the arrow finishes an upright turn.
    await act(async () => pending.resolve());
    act(() => vi.advanceTimersByTime(500));
    expect(visibleCheck()).toBeNull();
    expect(container.querySelector(".animate-refresh-spin")).not.toBeNull();

    act(() => vi.advanceTimersByTime(200));
    expect(visibleCheck()).not.toBeNull();
    expect(container.querySelector(".animate-refresh-spin")).toBeNull();

    // The check dwells ~900ms, then the arrow returns.
    act(() => vi.advanceTimersByTime(1000));
    expect(visibleCheck()).toBeNull();
    expect(arrowRestored()).toBe(true);
  });

  it("returns to the arrow without a check when the refresh fails", async () => {
    const pending = deferred();
    mocks.refresh.mockReturnValue(pending.promise);
    await render();

    clickRefresh();
    expect(container.querySelector(".animate-refresh-spin")).not.toBeNull();

    await act(async () => {
      mocks.errors[WS] = "boom";
      pending.resolve();
    });
    act(() => vi.advanceTimersByTime(700));
    expect(visibleCheck()).toBeNull();
    expect(container.querySelector(".animate-refresh-spin")).toBeNull();
    expect(arrowRestored()).toBe(true);
  });

  it("flashes a check on the pull button right after a successful pull", async () => {
    const pending = deferred();
    mocks.pull.mockReturnValue(pending.promise);
    await render();

    const button = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Pull"]',
    )!;
    act(() => button.click());
    // No spin for cloud icons: the cloud stays put while the pull runs.
    expect(container.querySelector(".animate-refresh-spin")).toBeNull();
    expect(button.querySelector(".lucide-check.opacity-100")).toBeNull();

    await act(async () => pending.resolve());
    // Without a spin lap to finish, the check lands immediately.
    act(() => vi.advanceTimersByTime(0));
    expect(button.querySelector(".lucide-check.opacity-100")).not.toBeNull();

    act(() => vi.advanceTimersByTime(1000));
    expect(button.querySelector(".lucide-check.opacity-100")).toBeNull();
  });

  it("shows no check on the push button when the push fails", async () => {
    mocks.push.mockRejectedValue(new Error("boom"));
    await render();

    const button = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Push"]',
    )!;
    await act(async () => button.click());
    act(() => vi.advanceTimersByTime(2000));
    expect(button.querySelector(".lucide-check.opacity-100")).toBeNull();
  });
});
