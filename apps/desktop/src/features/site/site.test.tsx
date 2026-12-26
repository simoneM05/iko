import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Message } from "@thock/ipc";
import "@thock/i18n";
import { localSite, siteInText } from "@thock/workbench/features/site/local-site";
import { useSites } from "@thock/workbench/features/site/store";
import { siteInChat } from "@thock/chat/features/chat/site-in-chat";
import tauri from "../../../src-tauri/tauri.conf.json";
import { SitePanel } from "./SitePanel";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("which addresses open inside Iko", () => {
  it("takes a site of this computer, however it is written", () => {
    const site = "http://localhost:5173/";
    for (const text of ["5173", ":5173", "localhost:5173", " http://localhost:5173 ", "http://0.0.0.0:5173", "http://[::1]:5173/", "http://[::]:5173"]) {
      expect(localSite(text)).toBe(site);
    }
    expect(localSite(":5173/cart?a=1")).toBe("http://localhost:5173/cart?a=1");
    expect(localSite("127.0.0.1:8080")).toBe("http://127.0.0.1:8080/");
  });

  it("refuses everything else, and Iko itself", () => {
    for (const text of [
      "", "example.com", "https://localhost:5173", "http://localhost.example.com:80", "http://localhost@example.com", "http://ipc.localhost",
      "http://tauri.localhost", "http://user:pass@localhost:5173", "file:///etc/passwd", "javascript:alert(1)", "tauri://localhost", "asset://localhost/etc", "99999",
    ]) expect(localSite(text), text).toBeNull();
    expect(localSite("localhost:1420", "http://localhost:1420")).toBeNull();
  });

  it("the app lets no other address into a frame", () => {
    const frames = /frame-src ([^;]+)/.exec(tauri.app.security.csp)![1].split(" ");
    expect(frames).toEqual(["'self'", "thock-preview:", "http://thock-preview.localhost", "http://localhost:*", "http://127.0.0.1:*"]);
  });

  it("reads the address a server prints, colours and full stops aside", () => {
    expect(siteInText("  \x1b[32m➜\x1b[39m  Local:   \x1b[36mhttp://localhost:\x1b[1m5173\x1b[22m/\x1b[39m\n  Network: use --host")).toBe("http://localhost:5173/");
    expect(siteInText("It runs at http://localhost:3100/cart.")).toBe("http://localhost:3100/cart");
    expect(siteInText("**http://localhost:3100** and `http://127.0.0.1:4000`")).toBe("http://127.0.0.1:4000/");
    expect(siteInText("https://example.com http://localhost")).toBeNull();
  });
});

describe("the site a chat speaks of", () => {
  let seq = 0;
  const say = (role: string, text: string, result?: unknown): Message => ({ seq: ++seq, role, text, result, ts: null });

  it("comes from commands and answers, not from files that were read", () => {
    expect(siteInChat([say("user", "go"), say("tool", "Bash", "Local: http://localhost:5173/")])).toBe("http://localhost:5173/");
    expect(siteInChat([say("user", "go"), say("tool", "Bash", { stdout: "up\nhttp://localhost:4321/\n" })])).toBe("http://localhost:4321/");
    expect(siteInChat([say("user", "go"), say("assistant", "Open http://localhost:3100.")])).toBe("http://localhost:3100/");
    expect(siteInChat([say("user", "go"), say("tool", "Read", "url: http://localhost:9999/")])).toBeNull();
    expect(siteInChat([say("user", "see http://localhost:9999/")])).toBeNull();
  });

  it("is the latest, and is let go after a few questions", () => {
    const chat = [say("user", "a"), say("tool", "Bash", "http://localhost:1111/"), say("tool", "Bash", "http://localhost:2222/")];
    expect(siteInChat(chat)).toBe("http://localhost:2222/");
    expect(siteInChat([...chat, ...Array.from({ length: 6 }, () => say("user", "and?"))])).toBeNull();
  });
});

describe("the Browser panel", () => {
  let root: Root;
  let container: HTMLDivElement;
  const render = (visible = true) => act(async () => root.render(<SitePanel workspacePath="/ws" visible={visible} onClose={() => {}} />));
  const frame = () => container.querySelector("iframe");
  beforeEach(() => {
    container = document.body.appendChild(document.createElement("div"));
    root = createRoot(container);
    useSites.setState({ byWorkspace: {}, requests: 0, shown: null });
  });
  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.useRealTimers();
  });
  const go = async (text: string) => {
    const field = container.querySelector("input")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, text);
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => container.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  };

  it("loads nothing until an address is given, and nothing while hidden", async () => {
    await render();
    expect(frame()).toBeNull();
    await go("5173");
    expect(frame()!.src).toBe("http://localhost:5173/");
    expect(useSites.getState().shown).toBe("/ws");
    await render(false);
    expect(frame()).toBeNull();
    expect(useSites.getState().shown).toBeNull();
  });

  it("the site can neither move the app away nor open windows", async () => {
    useSites.getState().open("localhost:5173", "/ws");
    await render();
    const allowed = frame()!.getAttribute("sandbox")!;
    expect(allowed).not.toMatch(/top-navigation|popups|downloads/);
  });

  it("says why an address outside this computer does not open", async () => {
    await render();
    await go("example.com");
    expect(container.querySelector('[role="alert"]')).not.toBeNull();
    expect(frame()).toBeNull();
  });

  it("says when nothing answers, and tries again", async () => {
    vi.useFakeTimers();
    useSites.getState().open("localhost:5173", "/ws");
    await render();
    const first = frame()!;
    await act(async () => void vi.advanceTimersByTime(7000));
    expect(container.querySelector('[role="status"]')!.textContent).toContain("localhost:5173");
    await act(async () => container.querySelector<HTMLButtonElement>('[role="status"] button')!.click());
    expect(frame()).not.toBe(first);
    await act(async () => void frame()!.dispatchEvent(new Event("load")));
    await act(async () => void vi.advanceTimersByTime(7000));
    expect(container.querySelector('[role="status"]')).toBeNull();
  });
});
