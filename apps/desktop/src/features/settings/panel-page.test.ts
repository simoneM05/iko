import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openPanelPage, usePanelPage } from "@thock/workbench/panel-page";

beforeEach(() => usePanelPage.setState({ page: null, requests: 0, engine: null }));
afterEach(() => { window.location.hash = ""; });

describe("asking for a page of the left panel", () => {
  it("counts every request, also for the same page", () => {
    openPanelPage("tasks");
    openPanelPage("tasks");
    expect(usePanelPage.getState()).toEqual({ page: "tasks", requests: 2, engine: null });
  });

  it("does not keep the engine of the request before", () => {
    openPanelPage("mcp", "codex");
    expect(usePanelPage.getState().engine).toBe("codex");
    openPanelPage("mcp");
    expect(usePanelPage.getState().engine).toBeNull();
  });

  it("closes the settings, and leaves any other address alone", () => {
    window.location.hash = "#/settings?page=agents";
    openPanelPage("skills");
    expect(window.location.hash).toBe("#/");
    window.location.hash = "#/elsewhere";
    openPanelPage("skills");
    expect(window.location.hash).toBe("#/elsewhere");
  });
});
