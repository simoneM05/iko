import { act, useEffect, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Settings from "lucide-react/dist/esm/icons/settings";
import i18n from "@thock/i18n";
import type { SettingsSearchEntry } from "@thock/settings/features/settings/settings-search";
import { SettingsRow } from "@thock/ui/components/application/settings/settings-rows";
import { SettingsShell, type SettingsNavGroup } from "@thock/settings/components/application/settings/settings-shell";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

// jsdom has no ResizeObserver; the rail's sortable list measures with one.
class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
vi.stubGlobal("ResizeObserver", ResizeObserverStub);

const GROUPS: SettingsNavGroup[] = [
  {
    id: "system",
    label: "System",
    items: [{ key: "demo", label: "Demo page", icon: Settings }],
  },
];
const TITLES = { demo: "Demo page" };
const ENTRIES: SettingsSearchEntry[] = [
  {
    page: "demo",
    anchor: "petCharacter",
    labelKey: "settings.petCharacter",
    sectionKey: "settings.pet",
  },
];

/** Paints the stub page's row on demand: General renders its rows only once its
 *  settings read lands, which is why a search hit cannot just querySelector on
 *  click. Driving the paint from the test (instead of a timer) keeps both the
 *  "nothing to scroll to yet" and the "reveal it once it appears" halves of
 *  that behavior deterministic. */
let paintPage: (() => void) | null = null;

function LatePage() {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    paintPage = () => setReady(true);
    return () => {
      paintPage = null;
    };
  }, []);
  return ready ? (
    <SettingsRow
      anchor="petCharacter"
      label={i18n.t("settings.petCharacter")}
    />
  ) : (
    <p>Loading…</p>
  );
}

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
  vi.useRealTimers();
});

async function render() {
  await act(async () => {
    root.render(
      <SettingsShell
        onClose={() => {}}
        defaultPage="demo"
        ariaLabel="Settings"
        groups={GROUPS}
        titles={TITLES}
        renderPage={() => <LatePage />}
        searchEntries={ENTRIES}
      />,
    );
  });
}

async function typeQuery(value: string) {
  const input = document.querySelector<HTMLInputElement>("nav input");
  if (!input) throw new Error("settings search input not rendered");
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )!.set!;
    setter.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

/** Let the page paint the row the reveal is waiting for. */
async function paintLatePage() {
  if (!paintPage) throw new Error("stub page not mounted");
  await act(async () => {
    paintPage!();
  });
}

/** Rail button whose text contains every fragment — a hit row reads
 *  "Character" over its card heading "Desktop pet". */
function railButton(...fragments: string[]): HTMLButtonElement | null {
  return (
    [...document.querySelectorAll<HTMLButtonElement>("nav button")].find(
      (button) => {
        const text = button.textContent ?? "";
        return fragments.every((fragment) => text.includes(fragment));
      },
    ) ?? null
  );
}

function anchoredRow(anchor: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(
    `[data-setting-anchor="${anchor}"]`,
  );
}

async function click(element: HTMLElement) {
  await act(async () => {
    element.click();
  });
}

describe("SettingsShell search", () => {
  it("lists rows inside the page under the page title, as a path", async () => {
    await render();
    await typeQuery("pet");
    expect(
      railButton(i18n.t("settings.petCharacter"), i18n.t("settings.pet")),
    ).not.toBeNull();
    // The page-title lane stays empty for a query no page name contains; the
    // page name still heads the hit lane.
    expect(railButton("Demo page")).toBeNull();
    expect(
      [...document.querySelectorAll("nav span")].some(
        (el) => el.textContent?.trim() === "Demo page",
      ),
    ).toBe(true);
  });

  it("keeps filtering page titles (the lane that existed before)", async () => {
    await render();
    await typeQuery("Demo");
    expect(railButton("Demo page")).not.toBeNull();
    expect(railButton(i18n.t("settings.petCharacter"))).toBeNull();
  });

  it("reveals the hit once the page paints it, and flashes the row", async () => {
    await render();
    await typeQuery("pet");
    const hit = railButton(
      i18n.t("settings.petCharacter"),
      i18n.t("settings.pet"),
    );
    expect(hit).not.toBeNull();
    await click(hit!);
    // General's rows arrive with its settings read: nothing to scroll to yet.
    expect(anchoredRow("petCharacter")).toBeNull();
    await paintLatePage();
    const row = anchoredRow("petCharacter");
    expect(row).not.toBeNull();
    expect(row!.className).toContain("ring-border-focus-ring");
  });

  it("drops the reveal ring after the flash window", async () => {
    vi.useFakeTimers();
    await render();
    await typeQuery("pet");
    await click(
      railButton(i18n.t("settings.petCharacter"), i18n.t("settings.pet"))!,
    );
    await paintLatePage();
    expect(anchoredRow("petCharacter")!.className).toContain(
      "ring-border-focus-ring",
    );
    await act(async () => {
      vi.advanceTimersByTime(1200);
    });
    expect(anchoredRow("petCharacter")!.className).not.toContain(
      "ring-border-focus-ring",
    );
  });

  it("opens the top hit on Enter", async () => {
    await render();
    await typeQuery("pet");
    const input = document.querySelector<HTMLInputElement>("nav input")!;
    await act(async () => {
      input.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
      );
    });
    await paintLatePage();
    expect(anchoredRow("petCharacter")).not.toBeNull();
  });

  it("shows the empty line when neither lane matches", async () => {
    await render();
    await typeQuery("zzz");
    expect(document.querySelector("nav")!.textContent).toContain(
      i18n.t("settings.searchEmpty"),
    );
  });
});

describe("SettingsShell search behind a pane tab", () => {
  const PANE_GROUPS: SettingsNavGroup[] = [
    {
      id: "system",
      label: "System",
      items: [{ key: "pane", label: "Pane page", icon: Settings }],
    },
  ];
  const PANE_ENTRIES: SettingsSearchEntry[] = [
    {
      page: "pane",
      anchor: "paneRow",
      labelKey: "settings.petScale",
      sectionKey: "settings.pet",
      activatorAnchor: "paneTab",
    },
  ];

  /** Page whose row only exists while a public-network-style pane tab is selected. */
  function PanePage() {
    const [open, setOpen] = useState(false);
    return (
      <>
        <button
          type="button"
          data-setting-anchor="paneTab"
          aria-pressed={open}
          onClick={() => setOpen(true)}
        >
          Remote
        </button>
        {open && (
          <SettingsRow anchor="paneRow" label={i18n.t("settings.petScale")} />
        )}
      </>
    );
  }

  it("opens the pane, then scrolls to and flashes the row inside it", async () => {
    await act(async () => {
      root.render(
        <SettingsShell
          onClose={() => {}}
          defaultPage="pane"
          ariaLabel="Settings"
          groups={PANE_GROUPS}
          titles={{ pane: "Pane page" }}
          renderPage={() => <PanePage />}
          searchEntries={PANE_ENTRIES}
        />,
      );
    });
    await typeQuery("Pet size");
    await click(
      railButton(i18n.t("settings.petScale"), i18n.t("settings.pet"))!,
    );
    const row = anchoredRow("paneRow");
    expect(row).not.toBeNull();
    expect(row!.className).toContain("ring-border-focus-ring");
    expect(
      container.querySelector("[data-setting-anchor=\"paneTab\"]")!
        .getAttribute("aria-pressed"),
    ).toBe("true");
  });
});

describe("SettingsShell chrome", () => {
  it("has one exit, the rail's Back to app row, with its Esc keycap revealed on hover", async () => {
    const onClose = vi.fn();
    await act(async () => {
      root.render(
        <SettingsShell
          onClose={onClose}
          defaultPage="demo"
          ariaLabel="Settings"
          groups={GROUPS}
          titles={TITLES}
          renderPage={() => <p>page</p>}
        />,
      );
    });
    // No close button above the sheet any more: the only button outside the
    // rail would be page content.
    expect(
      container.querySelector('button[aria-label="Settings"]'),
    ).toBeNull();
    const back = railButton(i18n.t("settings.backToApp"));
    expect(back).not.toBeNull();
    const keycap = back!.querySelector("kbd");
    expect(keycap?.textContent).toBe("Esc");
    expect(keycap?.className).toContain("opacity-0");
    expect(keycap?.className).toContain("group-hover:opacity-100");
    await click(back!);
    expect(onClose).toHaveBeenCalledTimes(1);
    // Escape still closes from anywhere.
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it("keeps a window drag region at the top of the rail and above the sheet", async () => {
    await render();
    expect(
      container.querySelector("nav [data-tauri-drag-region]"),
    ).not.toBeNull();
    const gutter = container.querySelector<HTMLElement>(
      "nav ~ div > [data-tauri-drag-region]",
    );
    expect(gutter).not.toBeNull();
    // The gutter is the 8px inset above the sheet (same as its other edges).
    expect(gutter!.className).toContain("h-2");
  });

  it("shows the page description under the title only when one is given", async () => {
    await act(async () => {
      root.render(
        <SettingsShell
          onClose={() => {}}
          defaultPage="demo"
          ariaLabel="Settings"
          groups={GROUPS}
          titles={TITLES}
          descriptions={{ demo: "What this page is for." }}
          renderPage={() => <p>page</p>}
        />,
      );
    });
    const header = container.querySelector("h1")!.closest("header")!;
    expect(header.textContent).toContain("What this page is for.");
    act(() => root.unmount());
    root = createRoot(container);
    await render();
    expect(container.querySelector("h1")!.closest("header")!.querySelectorAll("p").length).toBe(0);
  });
});
