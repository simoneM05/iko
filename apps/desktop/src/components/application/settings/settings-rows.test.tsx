import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SettingsCard, SettingsRow } from "@thock/ui/components/application/settings/settings-rows";
import { Switch } from "@thock/ui/components/base/switch/switch";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

function ToggleRow({ disabled = false, extra = false }: { disabled?: boolean; extra?: boolean }) {
  const [on, setOn] = useState(false);
  const [clicks, setClicks] = useState(0);
  return (
    <SettingsCard>
      <SettingsRow anchor="row" label="Sound" description="Play a sound when a run ends">
        <div className="flex items-center gap-2">
          {extra && (
            <button type="button" onClick={() => setClicks((n) => n + 1)}>
              Test {clicks}
            </button>
          )}
          <Switch aria-label="Sound" isSelected={on} onChange={setOn} isDisabled={disabled} />
        </div>
      </SettingsRow>
    </SettingsCard>
  );
}

const row = () => container.querySelector<HTMLElement>('[data-setting-anchor="row"]')!;
const toggle = () => container.querySelector<HTMLButtonElement>('[role="switch"]')!;

async function render(ui: React.ReactNode) {
  await act(async () => root.render(ui));
}

async function click(el: Element) {
  await act(async () => {
    (el as HTMLElement).click();
  });
}

describe("SettingsRow", () => {
  it("toggles the row's switch when the row background or its text is clicked", async () => {
    await render(<ToggleRow />);
    expect(toggle().getAttribute("aria-checked")).toBe("false");
    await click(row());
    expect(toggle().getAttribute("aria-checked")).toBe("true");
    await click(row().querySelector("p")!);
    expect(toggle().getAttribute("aria-checked")).toBe("false");
  });

  it("marks only a row with a switch as clickable", async () => {
    await render(<ToggleRow />);
    expect(row().className).toContain("cursor-pointer");
    await render(
      <SettingsCard>
        <SettingsRow anchor="row" label="Version">
          <span>1.0</span>
        </SettingsRow>
      </SettingsCard>,
    );
    expect(row().className).not.toContain("cursor-pointer");
  });

  it("toggles once when the switch itself is clicked", async () => {
    await render(<ToggleRow />);
    await click(toggle());
    expect(toggle().getAttribute("aria-checked")).toBe("true");
  });

  it("leaves the switch alone when another control in the row is clicked", async () => {
    await render(<ToggleRow extra />);
    const button = row().querySelector("button")!;
    await click(button);
    expect(button.textContent).toBe("Test 1");
    expect(toggle().getAttribute("aria-checked")).toBe("false");
  });

  it("does nothing for a disabled switch", async () => {
    await render(<ToggleRow disabled />);
    await click(row());
    expect(toggle().getAttribute("aria-checked")).toBe("false");
    expect(row().className).not.toContain("cursor-pointer");
  });

  it("never truncates the description", async () => {
    await render(<ToggleRow />);
    const description = [...row().querySelectorAll("p")].find(
      (p) => p.textContent === "Play a sound when a run ends",
    )!;
    expect(description.className).not.toContain("truncate");
  });
});
