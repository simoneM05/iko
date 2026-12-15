import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "@thock/i18n";
import type { AppSettings } from "@thock/ipc/ipc";
import { TextPrefsCard, familyOf } from "@thock/settings/features/settings/TextPrefsCard";

describe("text preferences", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
  });

  it("reads the picked family back from the saved CSS value", () => {
    expect(familyOf("")).toBe("");
    expect(familyOf("system")).toBe("");
    expect(familyOf("custom")).toBe("custom");
    expect(familyOf('"Inter Variable"')).toBe("Inter Variable");
    expect(familyOf("'Fira Code', monospace")).toBe("Fira Code");
  });

  it("shows the saved fonts and size without asking for installed fonts", async () => {
    const settings = { fontFamily: '"Geist Variable"', codeFontFamily: "", uiFontSize: 18 } as AppSettings;
    const onFontModeChange = vi.fn(async () => true);
    await act(async () =>
      root.render(
        <TextPrefsCard settings={settings} busy={false} onFontModeChange={onFontModeChange} onTypographyChange={vi.fn()} />,
      ),
    );
    const triggers = Array.from(container.querySelectorAll("button")).map((b) => b.textContent?.trim());
    expect(triggers).toEqual(["Geist", expect.stringMatching(/Predefinito|Default/), expect.stringContaining("113%")]);
    expect(onFontModeChange).not.toHaveBeenCalled();
  });
});
