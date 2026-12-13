import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "@/lib/i18n";
import { SidebarPrimaryNav } from "./sidebar-chrome";

/**
 * M0 入口验收：侧栏「自动化」占位项被原生「任务工作台」取代，
 * 点击打开工作台中心页签。
 */

declare global {
  // eslint-disable-next-line no-var
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  localStorage.clear();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
  await i18n.changeLanguage("en");
});

describe("SidebarPrimaryNav", () => {
  it("shows only the real entries, without the automation placeholder", () => {
    act(() => {
      root.render(<SidebarPrimaryNav onNewSession={() => {}} />);
    });

    const labels = [...container.querySelectorAll("button")].map((button) =>
      button.getAttribute("aria-label"),
    );
    expect(labels).toContain("New session");
    expect(labels).not.toContain("New browser");
    expect(labels).not.toContain("Mission Workbench");
    expect(container.textContent).not.toContain("Automation");
    expect(container.textContent).not.toContain("Coming soon");
  });
});
