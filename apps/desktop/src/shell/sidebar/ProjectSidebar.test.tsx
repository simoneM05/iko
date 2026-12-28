import { act, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "@thock/i18n";
import { TooltipProvider } from "@thock/ui/shadcn/tooltip";
import { resetUiPrefsCache, setUiPref } from "@thock/ui/kit/ui-prefs";
import { ProjectSidebar } from "./ProjectSidebar";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("ProjectSidebar", () => {
  let container: HTMLDivElement;
  let root: Root;
  const onNewInProject = vi.fn();
  const thread = (id: string, label: string, extra: object = {}) => ({ id, label, time: "1h", engine: "claude", ...extra });
  const DAY = 86_400_000;
  const sections = [
    {
      id: null,
      name: "",
      repos: [
        { id: "w1", label: "storefront", threads: [thread("a", "Guest checkout"), thread("b", "Search")] },
        { id: "w2", label: "mobile", threads: [thread("c", "Offline")], worktrees: [{ id: "w3", label: "fix", worktree: {}, threads: [thread("d", "Crash")] }] },
        { id: "w4", label: "infra", threads: [thread("e", "Backups")] },
        { id: "w5", label: "empty", threads: [] },
        {
          id: "w7", label: "pins",
          threads: [thread("p0", "Draft", { isDraft: true }), thread("p1", "Kept", { pinned: true }), thread("p2", "Other")],
          worktrees: [
            { id: "w8", label: "with pin", worktree: {}, threads: [thread("p3", "Kept too", { pinned: true }), thread("p4", "Aside")] },
            { id: "w9", label: "without", worktree: {}, threads: [thread("p5", "Plain")] },
          ],
        },
        {
          id: "w6", label: "home", threadLimit: 2,
          threads: [
            thread("h1", "Newest", { updatedAt: Date.now() - 2 * 3_600_000, folder: "repo/WaDash" }),
            thread("h2", "Second", { updatedAt: Date.now() - 3 * DAY }),
            thread("h3", "Third", { updatedAt: Date.now() - 40 * DAY }),
            thread("h4", "Asks", { updatedAt: Date.now() - 50 * DAY }),
          ],
        },
      ],
    },
  ] as unknown as ComponentProps<typeof ProjectSidebar>["sections"];
  const row = (label: string) =>
    [...container.querySelectorAll<HTMLElement>("[data-nav-row=project]")].find((el) => el.textContent!.includes(label))!;
  const end = (label: string) => row(label).parentElement!.querySelector<HTMLElement>("[data-project-end]");

  const shown = () => [...container.querySelectorAll("[data-thread-id^=h]")].map((el) => el.getAttribute("data-thread-id"));
  const chat = (id: string) => container.querySelector<HTMLElement>(`[data-thread-id=${id}]`)!;
  const more = () => container.querySelector<HTMLElement>("[data-nav-row=more]");

  beforeEach(async () => {
    localStorage.clear();
    resetUiPrefsCache();
    await i18n.changeLanguage("en");
    onNewInProject.mockClear();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    const noop = () => {};
    await act(async () =>
      root.render(
        <TooltipProvider>
          <ProjectSidebar
            sections={sections}
            activeThreadId="a"
            waitingIds={new Set(["e", "h4"])}
            onThreadSelect={noop}
            onThreadAction={noop}
            onCopyThreadId={noop}
            onNewConversation={noop}
            onNewInProject={onNewInProject}
            onAddProject={noop}
            onOpenSettingsPage={noop}
            onOpenSettings={noop}
            onSetProjectAlias={noop}
            onSetProjectArchived={noop}
            onSetProjectPinned={noop}
            onNewWorktree={noop}
            onDeleteWorktree={noop}
          />
        </TooltipProvider>,
      ),
    );
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
  });

  it("shows every project with its conversations; closed, it says what needs you, else how many it holds", async () => {
    for (const label of ["storefront", "mobile", "infra"]) {
      expect(row(label).getAttribute("aria-expanded")).toBe("true");
      expect(end(label)).toBeNull();
      await act(async () => row(label).click());
    }
    // Its worktrees' conversations count too.
    expect(end("mobile")!.textContent).toBe("2");
    expect(end("infra")!.querySelector("[aria-label]")!.getAttribute("aria-label")).toBe(i18n.t("shell.status.waiting"));
    expect(end("infra")!.textContent).not.toContain("1");
    expect(row("empty").getAttribute("aria-expanded")).toBe("false");
    expect(end("empty")).toBeNull();
  });

  it("folded, a project keeps its pinned conversations in sight", async () => {
    const seen = () => [...container.querySelectorAll("[data-thread-id^=p]")].filter((el) => !el.closest("[inert]")).map((el) => el.getAttribute("data-thread-id"));
    expect(seen()).toEqual(["p0", "p1", "p2", "p3", "p4", "p5"]);
    await act(async () => row("pins").click());
    expect(seen()).toEqual(["p1", "p3"]);
    // How many it hides, not how many it has.
    expect(end("pins")!.textContent).toBe("4");
    await act(async () => row("pins").click());
    expect(seen()).toHaveLength(6);
  });

  it("starts a conversation in the project from its row", async () => {
    await act(async () =>
      container.querySelector<HTMLButtonElement>(`[aria-label="${i18n.t("shell.newInProject", { project: "infra" })}"]`)!.click(),
    );
    expect(onNewInProject).toHaveBeenCalledWith("w4");
  });

  it("says when the last message was and where the conversation runs", () => {
    expect(chat("h1").querySelector("[data-row-time]")!.textContent).toBe(i18n.t("time.hours", { count: 2 }));
    expect(chat("h1").querySelector("[data-row-folder]")!.textContent).toBe("WaDash");
    expect(chat("h2").querySelector("[data-row-folder]")).toBeNull();
    // The mark says more than the time: it takes its place.
    expect(chat("h4").querySelector("[data-row-time]")).toBeNull();
  });

  it("never hides one that waits for an answer; the rest is one click away", async () => {
    expect(shown()).toEqual(["h1", "h2", "h4"]);
    expect(more()!.textContent).toBe(i18n.t("shell.showMore", { count: 1 }));
    await act(async () => more()!.click());
    expect(shown()).toEqual(["h1", "h2", "h3", "h4"]);
    await act(async () => more()!.click());
    expect(shown()).toEqual(["h1", "h2", "h4"]);
  });

  it("with only the last days chosen, older ones wait under show more", async () => {
    await act(async () => setUiPref("sidebarChatDays", 7));
    expect(shown()).toEqual(["h1", "h2", "h4"]);
    expect(more()).not.toBeNull();
  });
});
