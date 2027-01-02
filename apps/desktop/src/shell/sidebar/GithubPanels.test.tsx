import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { GhLogin, GithubMine } from "@thock/ipc/ipc";
import i18n from "@thock/i18n";
import { TooltipProvider } from "@thock/ui/shadcn/tooltip";
import { readUiPrefs, resetUiPrefsCache, setUiPref } from "@thock/ui/kit/ui-prefs";

const ipc = vi.hoisted(() => ({ gitGithubMine: vi.fn(), ghLoginGet: vi.fn(), ghLoginSet: vi.fn() }));
const openLink = vi.hoisted(() => vi.fn());
vi.mock("@thock/ipc/ipc", () => ({ ipc }));
vi.mock("@thock/workbench/features/site/open-link", () => ({ openLink }));

import { GithubPanels } from "./GithubPanels";
import { useMine } from "@thock/workbench/mine";
import { useGhLogin } from "../views/tracker/GhLogin";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const gh: GhLogin = { enabled: true, available: true, command: "gh auth token", host: "api.github.com" };
const at = new Date(Date.now() - 2 * 3_600_000).toISOString();
const mine: GithubMine = {
  pulls: {
    partial: false,
    items: [
      { repo: "acme/shop", number: 12, title: "Guest checkout", url: "https://github.com/acme/shop/pull/12", updatedAt: at, state: "asksReview" },
      { repo: "acme/shop", number: 9, title: "Faster search", url: "https://github.com/acme/shop/pull/9", updatedAt: at, state: "open" },
    ],
  },
  issues: {
    partial: true,
    items: [{ repo: "acme/app", number: 3, title: "Crash at start", url: "https://github.com/acme/app/issues/3", updatedAt: at }],
  },
};

describe("GithubPanels", () => {
  let container: HTMLDivElement;
  let root: Root;
  const onOpened = vi.fn();
  const mount = async () => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () =>
      root.render(
        <TooltipProvider>
          <GithubPanels onOpened={onOpened} />
        </TooltipProvider>,
      ),
    );
  };
  const panel = (name: string) => container.querySelector<HTMLElement>(`section[aria-label="${name}"]`)!;
  const press = async (el: Element, init: MouseEventInit = {}) =>
    act(async () => void el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ...init })));
  const toggle = (name: string) => press(panel(name).querySelector("[aria-expanded]")!);
  const button = (text: string) => [...document.querySelectorAll("button")].find((b) => b.textContent === text)!;

  beforeEach(async () => {
    localStorage.clear();
    resetUiPrefsCache();
    useMine.getState().forget();
    await i18n.changeLanguage("en");
    vi.clearAllMocks();
    ipc.gitGithubMine.mockResolvedValue(mine);
    ipc.ghLoginGet.mockResolvedValue(gh);
    ipc.ghLoginSet.mockResolvedValue(undefined);
    openLink.mockReturnValue(true);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
  });

  it("asks GitHub nothing until a panel is opened, then fills both with one read", async () => {
    await mount();
    expect(ipc.gitGithubMine).not.toHaveBeenCalled();
    await toggle("Pull requests");
    expect(ipc.gitGithubMine).toHaveBeenCalledTimes(1);
    expect(panel("Pull requests").textContent).toContain("Guest checkout");
    expect(panel("Pull requests").textContent).toContain("shop#12· review requested2h");
    // The other stays folded, and says how many there are.
    expect(panel("Issues").querySelector("ul")).toBeNull();
    expect(panel("Issues").textContent).toContain("1+");
    expect(readUiPrefs()).toMatchObject({ sidebarPulls: true, sidebarIssues: false });
  });

  it("reads once at startup when a panel was left open, and not again when the sidebar comes back", async () => {
    setUiPref("sidebarIssues", true);
    await mount();
    expect(ipc.gitGithubMine).toHaveBeenCalledTimes(1);
    expect(panel("Issues").textContent).toContain("Crash at start");
    expect(panel("Issues").textContent).toContain("Not all of them are here");
    await act(async () => root.unmount());
    container.remove();
    await mount();
    expect(ipc.gitGithubMine).toHaveBeenCalledTimes(1);
  });

  it("opens a row in the Browser panel, Ctrl included in what the link sees", async () => {
    await mount();
    await toggle("Pull requests");
    const row = panel("Pull requests").querySelector("li button")!;
    await press(row);
    expect(openLink.mock.calls[0]![0]).toBe("https://github.com/acme/shop/pull/12");
    expect(onOpened).toHaveBeenCalledTimes(1);
    openLink.mockReturnValue(false);
    await press(row, { ctrlKey: true });
    expect(openLink.mock.calls[1]![1].ctrlKey).toBe(true);
    expect(onOpened).toHaveBeenCalledTimes(1);
  });

  it("asks for the gh login with its confirmation, then reads", async () => {
    ipc.ghLoginGet.mockResolvedValue({ ...gh, enabled: false });
    ipc.gitGithubMine.mockRejectedValue("github.err.needs_gh");
    await mount();
    await toggle("Issues");
    expect(panel("Issues").textContent).toContain("GitHub CLI's login");
    await press(button("Use gh login"));
    expect(ipc.ghLoginSet).not.toHaveBeenCalled();
    expect(document.querySelector("[role=dialog]")!.textContent).toContain("gh auth token");
    ipc.gitGithubMine.mockResolvedValue(mine);
    ipc.ghLoginGet.mockResolvedValue(gh);
    await press([...document.querySelectorAll("[role=dialog] button")].find((b) => b.textContent === "Use gh login")!);
    expect(ipc.ghLoginSet).toHaveBeenCalledWith(true);
    expect(panel("Issues").textContent).toContain("Crash at start");
  });

  it("forgets what it read when the login is taken away", async () => {
    await mount();
    await toggle("Pull requests");
    ipc.ghLoginGet.mockResolvedValue({ ...gh, enabled: false });
    ipc.gitGithubMine.mockRejectedValue("github.err.needs_gh");
    await press(button("Stop using gh"));
    expect(ipc.ghLoginSet).toHaveBeenCalledWith(false);
    expect(container.textContent).not.toContain("Guest checkout");
    expect(button("Use gh login")).toBeTruthy();
  });

  it("follows the login wherever it is changed, on screen or not", async () => {
    function Elsewhere() {
      const login = useGhLogin(() => {});
      return <><button onClick={() => login.set(false)}>off elsewhere</button><button onClick={() => login.set(true)}>on elsewhere</button></>;
    }
    await mount();
    await toggle("Pull requests");
    const other = document.body.appendChild(document.createElement("div"));
    const otherRoot = createRoot(other);
    await act(async () => otherRoot.render(<Elsewhere />));
    ipc.ghLoginGet.mockResolvedValue({ ...gh, enabled: false });
    ipc.gitGithubMine.mockRejectedValue("github.err.needs_gh");
    await press(button("off elsewhere"));
    expect(container.textContent).not.toContain("Guest checkout");
    expect(button("Use gh login")).toBeTruthy();
    ipc.ghLoginGet.mockResolvedValue(gh);
    ipc.gitGithubMine.mockResolvedValue(mine);
    await press(button("on elsewhere"));
    expect(container.textContent).toContain("Guest checkout");
    // With the sidebar away.
    await act(async () => root.render(null));
    await press(button("off elsewhere"));
    expect(useMine.getState().data).toBeNull();
    await act(async () => otherRoot.unmount());
    other.remove();
  });

  it("keeps the list when a refresh fails, and says why", async () => {
    await mount();
    await toggle("Pull requests");
    ipc.gitGithubMine.mockRejectedValue("github.err.rate_limited");
    await press(panel("Pull requests").querySelector("[aria-label^=Refresh]")!);
    expect(panel("Pull requests").textContent).toContain("Guest checkout");
    expect(panel("Pull requests").querySelector("[role=alert]")!.textContent).toContain("limiting requests");
  });
});
