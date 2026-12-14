import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// ipc.ts subscribes to settings://changed at module scope; the stub keeps
// that subscription inert (the real transport needs Tauri internals).
vi.mock("@thock/ipc/transport", () => ({
  isWeb: true,
  listen: async () => () => {},
}));

import "@thock/i18n";
import { SkillsSection } from "@thock/agents/features/skills/SkillsSection";
import { McpSection } from "@thock/mcp/features/mcp/McpSection";

declare global {
  // eslint-disable-next-line no-var
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe("remote web access", () => {
  it("shows a local-management notice instead of management UI for Skills and MCP", async () => {
    await act(async () => {
      root.render(
        <div>
          <SkillsSection />
          <McpSection />
        </div>,
      );
    });
    expect(document.body.textContent).toContain("Desktop only");
    // No management affordances leak into a remote browser.
    expect(document.body.textContent).not.toContain("Import local skill");
    expect(document.body.textContent).not.toContain("Config inventory");
    expect(document.querySelectorAll('input[type="checkbox"]')).toHaveLength(0);
  });
});
