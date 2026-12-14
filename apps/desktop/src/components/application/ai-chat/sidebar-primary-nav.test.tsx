import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "@thock/i18n";
import { SidebarPrimaryNav } from "@thock/chat/components/application/ai-chat/sidebar-chrome";

/**
 * M0 entry acceptance: the sidebar "Automation" placeholder is replaced by
 * the native "Task workbench", which opens the workbench center tab on click.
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
