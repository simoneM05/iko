import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import i18n from "@thock/i18n";

import {
  isRemoteImageSrc,
  RemoteImage,
  remoteImageHost,
  resetRemoteImageApprovalsForTests,
} from "@thock/ui/components/base/remote-image";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("isRemoteImageSrc", () => {
  it.each([
    ["https://example.com/a.png", true],
    ["HTTP://example.com/a.png", true],
    ["data:image/png;base64,cG5n", false],
    ["blob:http://localhost/x", false],
    ["asset://localhost/a.png", false],
    ["http://asset.localhost/C%3A%2Fa.png", false],
    ["http://localhost:5173/a.png", false],
    ["./docs/a.png", false],
    ["/abs/a.png", false],
  ])("%s → %s", (src, remote) => {
    expect(isRemoteImageSrc(src)).toBe(remote);
  });

  it("names the host, port included, and falls back to the raw source", () => {
    expect(remoteImageHost("https://img.example.com:8443/a.png?x=1")).toBe("img.example.com:8443");
    expect(remoteImageHost("not a url")).toBe("not a url");
  });
});

describe("RemoteImage", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(async () => {
    await i18n.changeLanguage("en");
    resetRemoteImageApprovalsForTests();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  function render(src: string, alt = "") {
    act(() => root.render(<RemoteImage src={src} alt={alt} className="md-image" />));
  }

  it("shows a load button instead of fetching, then loads on click", () => {
    render("https://cdn.example.com/p.png", "chart");
    expect(container.querySelector("img")).toBeNull();
    const button = container.querySelector("button")!;
    expect(button.textContent).toBe("Load image from cdn.example.com · chart");
    expect(button.title).toBe("https://cdn.example.com/p.png");

    act(() => button.click());
    const img = container.querySelector("img")!;
    expect(img.getAttribute("src")).toBe("https://cdn.example.com/p.png");
    expect(img.className).toBe("md-image");
    expect(container.querySelector("button")).toBeNull();
  });

  it("asks again for a different URL in the same slot", () => {
    render("https://a.example.com/1.png");
    act(() => container.querySelector("button")!.click());
    render("https://b.example.com/2.png");
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("button")?.textContent).toContain("b.example.com");
  });

  it("falls back to the alt text when the approved image fails", () => {
    render("https://down.example.com/x.png", "diagram");
    act(() => container.querySelector("button")!.click());
    act(() => {
      container.querySelector("img")!.dispatchEvent(new Event("error"));
    });
    expect(container.querySelector("img")).toBeNull();
    expect(container.textContent).toBe("diagram");
  });

  it("uses the Italian label", async () => {
    await i18n.changeLanguage("it");
    render("https://example.com/x.png");
    expect(container.querySelector("button")?.textContent).toBe("Carica immagine da example.com");
  });
});
