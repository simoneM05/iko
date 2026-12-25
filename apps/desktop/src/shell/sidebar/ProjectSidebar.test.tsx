import { act, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "@thock/i18n";
import { TooltipProvider } from "@thock/ui/shadcn/tooltip";
import { ProjectSidebar } from "./ProjectSidebar";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("ProjectSidebar", () => {
  let container: HTMLDivElement;
  let root: Root;
  const onNewInProject = vi.fn();
  const thread = (id: string, label: string, extra: object = {}) => ({ id, label, time: "1h", engine: "claude", ...extra });
  const sections = [
    {
      id: null,
      name: "",
      repos: [
        { id: "w1", label: "storefront", threads: [thread("a", "Guest checkout"), thread("b", "Search")] },
        { id: "w2", label: "mobile", threads: [thread("c", "Offline")], worktrees: [{ id: "w3", label: "fix", worktree: {}, threads: [thread("d", "Crash")] }] },
        { id: "w4", label: "infra", threads: [thread("e", "Backups")] },
        { id: "w5", label: "empty", threads: [] },
      ],
    },
  ] as unknown as ComponentProps<typeof ProjectSidebar>["sections"];
  const row = (label: string) =>
    [...container.querySelectorAll<HTMLElement>("[data-nav-row=project]")].find((el) => el.textContent!.includes(label))!;
  const end = (label: string) => row(label).parentElement!.querySelector<HTMLElement>("[data-project-end]");

  beforeEach(async () => {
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
            waitingIds={new Set(["e"])}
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

  it("starts a conversation in the project from its row", async () => {
    await act(async () =>
      container.querySelector<HTMLButtonElement>(`[aria-label="${i18n.t("shell.newInProject", { project: "infra" })}"]`)!.click(),
    );
    expect(onNewInProject).toHaveBeenCalledWith("w4");
  });
});
