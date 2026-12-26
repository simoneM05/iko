import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CompanionSettings } from "@thock/ipc";

const { ipc, seen } = vi.hoisted(() => ({
  ipc: {
    getAppSettings: vi.fn(async () => ({})),
    updateCompanion: vi.fn(async (_patch: unknown) => {}),
  },
  /** Whether the stage was asked to move, newest last. */
  seen: [] as boolean[],
}));
vi.mock("@thock/ipc", () => ({
  ipc: new Proxy(ipc, {
    get: (target, prop) => (prop in target ? Reflect.get(target, prop) : async () => null),
  }),
}));
vi.mock("@thock/ipc/transport", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@thock/ipc/transport")>()),
  isWeb: false,
}));
vi.mock("@thock/ipc/platform", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@thock/ipc/platform")>()),
  isWeb: false,
}));
vi.mock("@thock/pet/features/companion/CompanionCanvas", async (importOriginal) => {
  const real = await importOriginal<typeof import("@thock/pet/features/companion/CompanionCanvas")>();
  return {
    ...real,
    CompanionCanvas: (props: Parameters<typeof real.CompanionCanvas>[0]) => {
      seen.push(props.visible ?? true);
      return <real.CompanionCanvas {...props} />;
    },
  };
});

import i18n from "@thock/i18n";
import {
  companionState,
  DEFAULT_PREFS,
  loadCompanions,
  updatePrefs,
} from "@thock/pet/features/companion/companion-store";
import { CompanionSection } from "@thock/settings/features/settings/CompanionSection";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
// jsdom has no canvas: the section must work without a picture.
HTMLCanvasElement.prototype.getContext = (() => null) as typeof HTMLCanvasElement.prototype.getContext;

let intersect: ((entries: { isIntersecting: boolean }[]) => void) | null = null;
const disconnect = vi.fn();
vi.stubGlobal(
  "IntersectionObserver",
  class {
    constructor(callback: typeof intersect) {
      intersect = callback;
    }
    observe() {}
    disconnect = disconnect;
  },
);

let container: HTMLDivElement;
let root: Root;

beforeEach(async () => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root.render(<CompanionSection />);
    await loadCompanions();
  });
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  // One store for the whole app: back to how it starts.
  const { enabled, selected, when, answer, size, motion } = DEFAULT_PREFS;
  await updatePrefs({ enabled, selected, when, answer, size, motion });
  await settle();
  vi.clearAllMocks();
});

const button = (name: string) => {
  const found = [...container.querySelectorAll<HTMLButtonElement>("button")].find(
    (element) => (element.getAttribute("aria-label") ?? element.textContent?.trim()) === name,
  );
  if (!found) throw new Error(`no button: ${name}`);
  return found;
};
/** Lets the writes, which leave one at a time, go through. */
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
const click = (name: string) =>
  act(async () => {
    button(name).click();
    await settle();
  });
const prefs = (): CompanionSettings => companionState().prefs;

describe("the companion's settings", () => {
  it("starts off and turns on with one switch", async () => {
    expect(prefs().enabled).toBe(false);
    await click(i18n.t("companion.enable"));
    expect(prefs().enabled).toBe(true);
    expect(ipc.updateCompanion).toHaveBeenCalledWith({ enabled: true });
  });

  it("changes the behaviour, and says when it would not be visible", async () => {
    await click(i18n.t("companion.states.working"));
    await click(i18n.t("companion.enable"));
    expect(container.textContent).not.toContain(i18n.t("companion.notNow"));
    await click(i18n.t("companion.when.needed"));
    expect(ipc.updateCompanion).toHaveBeenLastCalledWith({ when: "needed" });
    expect(container.textContent).toContain(i18n.t("companion.notNow"));
  });

  it("chooses a companion and its colour, each keeping the other", async () => {
    expect(button(i18n.t("companion.models.net")).getAttribute("aria-checked")).toBe("true");
    await click(i18n.t("companion.tints.blue"));
    expect(ipc.updateCompanion).toHaveBeenLastCalledWith({ selected: "net-blue" });
    await click(i18n.t("companion.models.visor"));
    expect(ipc.updateCompanion).toHaveBeenLastCalledWith({ selected: "visor-blue" });
    expect(button(i18n.t("companion.models.visor")).getAttribute("aria-checked")).toBe("true");
    await click(i18n.t("companion.models.visor"));
    expect(ipc.updateCompanion).toHaveBeenCalledTimes(2);
  });

  it("holds still when it is scrolled away or the window is hidden", async () => {
    expect(seen.at(-1)).toBe(true);
    await act(async () => intersect!([{ isIntersecting: false }]));
    expect(seen.at(-1)).toBe(false);
    await act(async () => intersect!([{ isIntersecting: true }]));
    expect(seen.at(-1)).toBe(true);
    const hidden = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    await act(async () => void document.dispatchEvent(new Event("visibilitychange")));
    expect(seen.at(-1)).toBe(false);
    hidden.mockRestore();
    await act(async () => void document.dispatchEvent(new Event("visibilitychange")));
    expect(seen.at(-1)).toBe(true);
    await act(async () => root.render(null));
    expect(disconnect).toHaveBeenCalled();
  });
});
