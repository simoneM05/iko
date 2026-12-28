import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "@thock/i18n";
import { AddMenu } from "@thock/chat/components/application/ai-chat/add-menu";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

function rowByText(...texts: string[]): HTMLButtonElement | null {
  return [...document.querySelectorAll<HTMLButtonElement>("button")].find(
    (b) => texts.some((text) => b.textContent?.includes(text)),
  ) ?? null;
}

describe("AddMenu rows", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(async () => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
  });

  async function openMenu(ui: React.ReactElement) {
    await act(async () => {
      root.render(ui);
    });
    const trigger = container.querySelector<HTMLButtonElement>("button");
    expect(trigger).toBeTruthy();
    await act(async () => {
      trigger!.click();
    });
  }

  it("fires onPickFiles when the files row is clicked", async () => {
    const onPickFiles = vi.fn();
    await openMenu(<AddMenu onPickFiles={onPickFiles} />);
    const row = rowByText("Files");
    expect(row).toBeTruthy();
    expect(row!.disabled).toBe(false);
    await act(async () => {
      row!.click();
    });
    expect(onPickFiles).toHaveBeenCalledTimes(1);
  });

  it("keeps the files row disabled without a handler", async () => {
    await openMenu(<AddMenu />);
    const row = rowByText("Files");
    expect(row).toBeTruthy();
    expect(row!.disabled).toBe(true);
  });

  it("has a row of its own for folders, which the file window cannot return", async () => {
    const onPickFiles = vi.fn();
    const onPickFolders = vi.fn();
    await openMenu(<AddMenu onPickFiles={onPickFiles} onPickFolders={onPickFolders} />);
    const row = rowByText("Folders");
    expect(row).toBeTruthy();
    await act(async () => {
      row!.click();
    });
    expect(onPickFolders).toHaveBeenCalledTimes(1);
    expect(onPickFiles).not.toHaveBeenCalled();
  });

  it("fires onPickSkills when the skills row is clicked", async () => {
    const onPickSkills = vi.fn();
    await openMenu(<AddMenu onPickSkills={onPickSkills} />);
    const row = rowByText("Skills");
    expect(row).toBeTruthy();
    expect(row!.disabled).toBe(false);
    await act(async () => {
      row!.click();
    });
    expect(onPickSkills).toHaveBeenCalledTimes(1);
  });

  it("keeps the skills row disabled without a handler", async () => {
    await openMenu(<AddMenu />);
    const row = rowByText("Skills");
    expect(row).toBeTruthy();
    expect(row!.disabled).toBe(true);
  });

  it("no longer renders the goal and plan rows", async () => {
    await openMenu(<AddMenu onPickFiles={vi.fn()} onPickSkills={vi.fn()} />);
    expect(rowByText("Goal")).toBeNull();
    expect(rowByText("Plan mode")).toBeNull();
  });
});
