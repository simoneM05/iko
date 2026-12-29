import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "@thock/i18n";
import type { PdfEvents } from "@thock/files/features/files/pdf/pdf-session";

const mocks = vi.hoisted(() => ({ openPdf: vi.fn(), openLink: vi.fn(), reloadFile: vi.fn() }));
vi.mock("@thock/files/features/files/pdf/pdf-session", () => ({ openPdf: mocks.openPdf }));
vi.mock("@thock/workbench/features/site/open-link", () => ({ openLink: mocks.openLink }));

import PdfView from "@thock/files/features/files/pdf/PdfView";
import { useFilesStore } from "@thock/files/features/files/store";
import { useHandoff } from "@thock/workbench/handoff";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("PdfView", () => {
  let container: HTMLDivElement;
  let root: Root;
  let events: PdfEvents;
  let pagesBox: HTMLElement;
  const session = { goTo: vi.fn(), zoom: vi.fn(), fitWidth: vi.fn(), find: vi.fn(), endFind: vi.fn(), readText: vi.fn(), close: vi.fn() };

  beforeEach(async () => {
    vi.clearAllMocks();
    await i18n.changeLanguage("en");
    mocks.openPdf.mockImplementation((_path: string, box: HTMLElement, on: PdfEvents) => {
      events = on;
      pagesBox = box;
      return session;
    });
    useFilesStore.setState({ reloadFile: mocks.reloadFile });
    useHandoff.setState({ request: null });
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => root.render(<PdfView path="/ws/a.pdf" reference="docs/a.pdf" name="a.pdf" active />));
  });
  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  const button = (label: string) => container.querySelector<HTMLButtonElement>(`button[aria-label*="${label}"]`);
  const ready = (pages = 12) => act(async () => events.onReady(pages));
  const type = (input: HTMLInputElement, value: string) => act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });

  it("opens the file, shows the tools once it is read, and lets go of it", async () => {
    expect(mocks.openPdf).toHaveBeenCalledWith("/ws/a.pdf", expect.any(HTMLElement), expect.anything());
    expect(button("Zoom in")).toBeNull();
    await ready();
    expect(container.textContent).toContain("of 12");
    await act(async () => button("Zoom in")!.click());
    expect(session.zoom).toHaveBeenCalledWith(1);
    await act(async () => root.render(null));
    expect(session.close).toHaveBeenCalledTimes(1);
  });

  it("goes to the page typed and drops what is not a number", async () => {
    await ready();
    const field = container.querySelector<HTMLInputElement>("input[inputmode=numeric]")!;
    const enter = () => act(async () => field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
    await type(field, "7");
    await enter();
    expect(session.goTo).toHaveBeenCalledWith(7);
    await type(field, "abc");
    await enter();
    expect(session.goTo).toHaveBeenCalledTimes(1);
    expect(field.value).toBe("1");
  });

  it("Esc drops the page typed without closing the panel", async () => {
    await ready();
    const field = container.querySelector<HTMLInputElement>("input[inputmode=numeric]")!;
    const escape = async () => {
      const event = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
      await act(async () => field.dispatchEvent(event));
      return event.defaultPrevented;
    };
    await type(field, "7");
    expect(await escape()).toBe(true);
    expect(field.value).toBe("1");
    // With nothing typed it is the panel's.
    expect(await escape()).toBe(false);
  });

  it("asks for the password again when it was wrong", async () => {
    const answer = vi.fn();
    await act(async () => events.onPassword(false, answer));
    expect(container.querySelector("[role=alert]")).toBeNull();
    await type(container.querySelector<HTMLInputElement>("input[type=password]")!, "one");
    await act(async () => container.querySelector("form")!.requestSubmit());
    expect(answer).toHaveBeenCalledWith("one");
    await act(async () => events.onPassword(true, answer));
    expect(container.querySelector("[role=alert]")?.textContent).toBe(i18n.t("files.pdf.wrongPassword"));
  });

  it("passes the text of the document and says when it is only a part", async () => {
    await ready();
    session.readText.mockResolvedValueOnce({ text: "T", from: 3, to: 5, pages: 12 });
    await act(async () => button(i18n.t("files.pdf.passText"))!.click());
    expect(useHandoff.getState().request?.item).toMatchObject({ name: "a.pdf pp. 3-5" });
    expect(container.querySelector("[aria-live]")?.textContent).toBe(i18n.t("files.pdf.partPassed", { from: 3, to: 5, pages: 12 }));
  });

  it("says when a page too long was cut", async () => {
    await ready(1);
    session.readText.mockResolvedValueOnce({ text: "T", from: 1, to: 1, pages: 1, cut: true });
    await act(async () => button(i18n.t("files.pdf.passText"))!.click());
    expect(container.querySelector("[aria-live]")?.textContent).toBe(i18n.t("files.pdf.cutPassed", { page: 1, pages: 1 }));
  });

  it("says that a scan has no text instead of passing nothing", async () => {
    await ready();
    session.readText.mockResolvedValueOnce(null);
    await act(async () => button(i18n.t("files.pdf.passText"))!.click());
    expect(useHandoff.getState().request).toBeNull();
    expect(container.querySelector("[aria-live]")?.textContent).toBe(i18n.t("files.pdf.noText"));
  });

  it("opens web links like the others and never navigates the window", async () => {
    await ready();
    for (const href of ["https://example.com/", "javascript:alert(1)", "file:///etc/passwd", "#p3"]) {
      const link = document.createElement("a");
      link.setAttribute("href", href);
      pagesBox.firstElementChild!.append(link);
      const click = new MouseEvent("click", { bubbles: true, cancelable: true });
      await act(async () => link.dispatchEvent(click));
      expect(click.defaultPrevented).toBe(true);
    }
    expect(mocks.openLink.mock.calls.map(([href]) => href)).toEqual(["https://example.com/"]);
  });

  it("shows a damaged file as such, with a way to read it again", async () => {
    await act(async () => events.onProblem({ kind: "damaged" }));
    expect(container.querySelector("[role=alert]")?.textContent).toBe(i18n.t("files.pdf.damaged"));
    await act(async () => button("Refresh")!.click());
    expect(mocks.reloadFile).toHaveBeenCalledWith("/ws/a.pdf");
  });

  it("searches as you type, steps through the matches and clears them on close", async () => {
    await ready();
    await act(async () => button(i18n.t("files.pdf.search"))!.click());
    const field = [...container.querySelectorAll<HTMLInputElement>("input")].find((e) => e.inputMode !== "numeric")!;
    await type(field, "total");
    expect(session.find).toHaveBeenLastCalledWith({ query: "total", caseSensitive: false, wholeWord: false });
    await act(async () => events.onFound(2, 9));
    expect(container.textContent).toContain("2/9");
    await act(async () => field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
    expect(session.find).toHaveBeenLastCalledWith(expect.anything(), true, false);
    session.endFind.mockClear();
    await act(async () => button(i18n.t("files.pdf.search"))!.click());
    expect(session.endFind).toHaveBeenCalled();
  });
});
