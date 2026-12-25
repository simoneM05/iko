import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CompanionSettings } from "@thock/ipc";

const { ipc, pickFile, pickSavePath } = vi.hoisted(() => ({
  ipc: {
    getAppSettings: vi.fn(async () => ({})),
    listCompanions: vi.fn(async () => []),
    updateCompanion: vi.fn(async (_patch: unknown) => {}),
    saveCompanion: vi.fn(async (_id: string, _text: string) => {}),
    deleteCompanion: vi.fn(async (_id: string) => {}),
    importCompanion: vi.fn(async (_path: string) => ""),
    exportCompanion: vi.fn(async (_path: string, _text: string) => {}),
  },
  pickFile: vi.fn(async (): Promise<string | null> => null),
  pickSavePath: vi.fn(async (): Promise<string | null> => null),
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
  pickFile,
  pickSavePath,
}));

import i18n from "@thock/i18n";
import {
  companionState,
  DEFAULT_PREFS,
  deleteCompanion,
  flushCompanions,
  loadCompanions,
  resetCompanion,
  updatePrefs,
} from "@thock/pet/features/companion/companion-store";
import { companionOf, companionText } from "@thock/pet/features/companion/format";
import { modelById } from "@thock/pet/features/companion/models";
import { CompanionSection } from "@thock/settings/features/settings/CompanionSection";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
// jsdom has no canvas: the section must work without a picture.
HTMLCanvasElement.prototype.getContext = (() => null) as typeof HTMLCanvasElement.prototype.getContext;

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
  for (const id of [...companionState().files.keys()]) {
    deleteCompanion(id);
    resetCompanion(id);
  }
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
const own = () => [...companionState().files.entries()];

async function write(text: string) {
  const area = container.querySelector("textarea")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(area, text);
    area.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

describe("the companion's settings", () => {
  it("starts off and turns on with one switch", async () => {
    expect(prefs().enabled).toBe(false);
    await click(i18n.t("companion.enable"));
    expect(prefs().enabled).toBe(true);
    expect(ipc.updateCompanion).toHaveBeenCalledWith({ enabled: true });
  });

  it("changes the behaviour, and says when it would not be visible", async () => {
    await click(i18n.t("companion.tabs.behavior"));
    expect(container.textContent).toContain(i18n.t("companion.isOff"));
    await click(i18n.t("companion.enable"));
    expect(container.textContent).not.toContain(i18n.t("companion.isOff"));
    await click(i18n.t("companion.when.needed"));
    expect(ipc.updateCompanion).toHaveBeenLastCalledWith({ when: "needed" });
    expect(container.textContent).toContain(i18n.t("companion.notNow"));
  });

  it("chooses a companion of the catalogue", async () => {
    await click(i18n.t("companion.models.robot"));
    expect(ipc.updateCompanion).toHaveBeenLastCalledWith({ selected: "robot" });
    expect(button(i18n.t("companion.models.robot")).getAttribute("aria-pressed")).toBe("true");
  });

  it("deletes only at the second click, and never a model", async () => {
    expect(() => button(i18n.t("companion.delete"))).toThrow();
    await click(i18n.t("companion.duplicate"));
    expect(own()).toHaveLength(1);
    expect(own()[0]![1].name).toBe("Core 2");
    await click(i18n.t("companion.delete"));
    expect(own()).toHaveLength(1);
    await click(i18n.t("companion.deleteSure"));
    expect(own()).toHaveLength(0);
    expect(ipc.deleteCompanion).toHaveBeenCalledOnce();
  });

  it("applies the JSON while it is right, names the mistake when it is not", async () => {
    await click(i18n.t("companion.create"));
    await click("JSON");
    const area = container.querySelector("textarea")!;
    const text = area.value;
    await write(text.replace('"width": 1,', '"width": 1.2,'));
    expect(own()[0]![1].shape.width).toBe(1.2);
    await write(text.replace('"width": 1,', '"width": 7,'));
    expect(own()[0]![1].shape.width).toBe(1.2);
    expect(area.getAttribute("aria-invalid")).toBe("true");
    expect(container.querySelector("footer")!.textContent).toContain(
      i18n.t("companion.line", { n: 5, message: i18n.t("companion.errors.range", { min: 0.7, max: 1.4 }) }),
    );
    // What the user wrote stays there to be fixed.
    expect(area.value).toContain('"width": 7');
  });

  it("does not save the shown name into a model of the app", async () => {
    await click(i18n.t("companion.customize"));
    await click("JSON");
    const { value } = container.querySelector("textarea")!;
    expect(value).toContain('"name": "Core"');
    await write(value.replace('"width": 1,', '"width": 1.1,'));
    flushCompanions();
    await act(settle);
    expect(ipc.saveCompanion).toHaveBeenCalledWith("core", expect.stringContaining('"name": ""'));
  });

  it("imports a good file and refuses a bad one with its line", async () => {
    pickFile.mockResolvedValue("/tmp/friend.json");
    ipc.importCompanion.mockResolvedValueOnce('{\n  "shape": {\n    "body": "dragon"\n  }\n}');
    await click(i18n.t("companion.importFile"));
    expect(own()).toHaveLength(0);
    expect(container.textContent).toContain(i18n.t("companion.errors.unknownValue", { value: "dragon" }));

    ipc.importCompanion.mockResolvedValueOnce(companionText(companionOf(modelById("spark"), "Friend")));
    await click(i18n.t("companion.importFile"));
    expect(own()[0]![1].name).toBe("Friend");
    expect(prefs().selected).toBe(own()[0]![0]);
    expect(container.textContent).toContain(i18n.t("companion.imported", { name: "Friend" }));
  });

  it("says so when the system refuses the file, and does nothing when the dialog is closed", async () => {
    pickSavePath.mockResolvedValueOnce(null);
    await click(i18n.t("companion.exportFile"));
    expect(ipc.exportCompanion).not.toHaveBeenCalled();
    pickSavePath.mockResolvedValueOnce("/root/core.json");
    ipc.exportCompanion.mockRejectedValueOnce("not allowed");
    await click(i18n.t("companion.exportFile"));
    expect(container.textContent).toContain("not allowed");
  });
});
