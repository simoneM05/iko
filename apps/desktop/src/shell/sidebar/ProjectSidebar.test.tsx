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
  const project = (label: string) =>
    [...document.querySelectorAll<HTMLElement>("[data-nav-row=project]")].find((el) => el.textContent!.includes(label))!;
  const end = (label: string) => project(label).parentElement!.querySelector<HTMLElement>("[data-project-end]");
  const scope = () => container.querySelector<HTMLElement>("[data-scope]")!;
  const openMenu = () => act(async () => scope().click());
  const shown = (prefix = "") => [...container.querySelectorAll("[data-thread-id]")].map((el) => el.getAttribute("data-thread-id")!).filter((id) => id.startsWith(prefix));
  const chat = (id: string) => container.querySelector<HTMLElement>(`[data-thread-id=${id}]`)!;
  const more = () => container.querySelector<HTMLElement>("[data-nav-row=more]");
  const named = (label: string) => document.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`)!;

  const render = (waiting = ["e", "h4"], list = sections) => {
    const noop = () => {};
    return act(async () =>
      root.render(
        <TooltipProvider>
          <ProjectSidebar
            sections={list} activeThreadId="a" waitingIds={new Set(waiting)} onThreadSelect={noop} onThreadAction={noop} onCopyThreadId={noop}
            onNewInProject={onNewInProject} onAddProject={noop} asking={false} onStopAsking={noop} onNew={noop} onClone={noop}
            onSetProjectAlias={noop} onSetProjectArchived={noop} onSetProjectPinned={noop} onNewWorktree={noop} onDeleteWorktree={noop}
          />
        </TooltipProvider>,
      ),
    );
  };

  beforeEach(async () => {
    localStorage.clear();
    resetUiPrefsCache();
    await i18n.changeLanguage("en");
    onNewInProject.mockClear();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    await render();
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
  });

  it("lists the chats of every project by the day of their last message", async () => {
    const parts = [...container.querySelectorAll("[data-part]")].map((el) => el.getAttribute("data-part"));
    // The one not sent yet is first and has no heading.
    expect(parts[0]).toBe("pinned");
    expect(parts.at(-1)).toBe("older");
    expect(parts).toContain(new Date().getHours() < 2 ? "yesterday" : "today");
    expect(shown().slice(0, 3)).toEqual(["p0", "p1", "p3"]);
    // Whose it is under the title; one in a worktree also says its branch.
    expect(chat("e").querySelector("[data-row-where]")!.textContent).toBe("infra");
    expect(chat("d").querySelector("[data-row-where]")!.textContent).toBe("mobilefix");
    await act(async () => void chat("c").dispatchEvent(new MouseEvent("mouseover", { bubbles: true })));
    expect(chat("c").title).toBe("mobile");
  });

  it("a chat that changes state keeps its row and its place", async () => {
    const before = chat("c");
    const order = shown();
    const list = structuredClone(sections);
    const offline = list[0]!.repos[1]!.threads[0]!;
    const state = () => chat("c").getAttribute("data-state");
    offline.streaming = true;
    await render(["e"], structuredClone(list));
    expect(state()).toBe("working");
    await render(["e", "c"], structuredClone(list));
    expect(state()).toBe("waiting");
    // Said in words too: a light and a border are not heard.
    expect(chat("c").textContent).toContain(i18n.t("shell.status.waiting"));
    Object.assign(offline, { streaming: false, unseen: true });
    await render(["e"], structuredClone(list));
    expect(state()).toBe("unread");
    expect(chat("c")).toBe(before);
    expect(shown().filter((id) => id !== "h4")).toEqual(order.filter((id) => id !== "h4"));
  });

  it("shows the pull request and the issue of a chat, whatever its agent", async () => {
    const list = structuredClone(sections);
    Object.assign(list[0]!.repos[1]!.threads[0]!, { engine: "codex", pullUrl: "https://github.com/acme/mobile/pull/48", issueUrl: "https://github.com/acme/mobile/issues/42" });
    await render([], list);
    const said = [...chat("c").querySelectorAll("[data-row-where] [role=img]")].map((el) => [el.textContent, el.getAttribute("aria-label")]);
    expect(said).toEqual([["#48", i18n.t("shell.pull", { number: 48 })], ["#42", i18n.t("shell.issue", { number: 42 })]]);
  });

  it("goes into a project from the menu, its worktrees too, and back to all", async () => {
    await openMenu();
    await act(async () => project("mobile").click());
    expect(scope().textContent).toBe("mobile");
    expect(shown()).toEqual(["c", "d"]);
    // Its name would be the same on every row.
    expect(chat("c").querySelector("[data-row-where]")).toBeNull();
    await openMenu();
    await act(async () => container.querySelector<HTMLElement>("[data-nav-row=all]")!.click());
    expect(scope().textContent).toBe(i18n.t("shell.allProjects"));
    expect(shown()).toContain("a");
  });

  it("a project that is not there any more means all of them; an empty one says so", async () => {
    await act(async () => setUiPref("sidebarScope", "gone"));
    expect(shown()).toContain("a");
    await act(async () => setUiPref("sidebarScope", "w5"));
    expect(shown()).toEqual([]);
    expect(container.textContent).toContain(i18n.t("shell.noConversations"));
  });

  it("the menu says of each project how many chats ask something", async () => {
    await openMenu();
    expect(end("infra")!.textContent).toBe(i18n.t("shell.questions", { count: 1 }));
    expect(end("mobile")!.textContent).toBe("");
    expect(project("storefront").textContent).toBe("storefront");
  });

  it("starts a conversation in the project from its row", async () => {
    await openMenu();
    await act(async () => named(i18n.t("shell.newInProject", { project: "infra" })).click());
    expect(onNewInProject).toHaveBeenCalledWith("w4");
  });

  it("says when the last message was and where the conversation runs", async () => {
    await act(async () => void chat("h1").dispatchEvent(new MouseEvent("mouseover", { bubbles: true })));
    expect(chat("h1").title).toContain(i18n.t("time.hours", { count: 2 }));
    expect(chat("h1").querySelector("[data-row-where]")!.textContent).toBe("home/WaDash");
    expect(chat("h2").querySelector("[data-row-where]")!.textContent).toBe("home");
  });

  it("never hides one that waits for an answer; the rest is one click away", async () => {
    expect(shown("h")).toEqual(["h1", "h2", "h4"]);
    expect(more()!.textContent).toBe(i18n.t("shell.showMore", { count: 1 }));
    await act(async () => more()!.click());
    expect(shown("h")).toEqual(["h1", "h2", "h3", "h4"]);
    await act(async () => more()!.click());
    expect(shown("h")).toEqual(["h1", "h2", "h4"]);
  });

  it("with only the last days chosen, older ones wait under show more", async () => {
    await act(async () => setUiPref("sidebarChatDays", 7));
    expect(shown("h")).toEqual(["h1", "h2", "h4"]);
    expect(more()).not.toBeNull();
  });
});
