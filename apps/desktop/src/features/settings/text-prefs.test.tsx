import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "@thock/i18n";
import { BUNDLED_UI_FONTS, familyOf, FontRow } from "@thock/settings/features/settings/FontRow";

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

  async function render(value: string) {
    const onWantInstalled = vi.fn();
    await act(async () =>
      root.render(
        <FontRow
          anchor="font"
          label="Font"
          value={value}
          bundled={BUNDLED_UI_FONTS}
          installed={null}
          busy={false}
          onWantInstalled={onWantInstalled}
          onChange={vi.fn()}
        />,
      ),
    );
    return onWantInstalled;
  }
  const shown = () => container.querySelector("button")?.textContent?.trim();

  it("shows the saved font without asking for the installed ones", async () => {
    const onWantInstalled = await render('"Geist Variable"');
    expect(shown()).toBe("Geist");
    expect(onWantInstalled).not.toHaveBeenCalled();
  });

  it("keeps a font typed by hand on the list", async () => {
    await render("'Maple Mono', monospace");
    expect(shown()).toBe("Maple Mono");
  });
});
