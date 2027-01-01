import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ipc, type Message, type SiteViewState } from "@thock/ipc";
import "@thock/i18n";
import { localSite, siteInText } from "@thock/workbench/features/site/local-site";
import { openLink } from "@thock/workbench/features/site/open-link";
import { PUBLISHED_KEY, usePublished } from "@thock/workbench/features/site/published";
import { consentOf, useConsentOf, useReaders, viewOfTab } from "@thock/workbench/features/site/readers";
import { activeTab, hasUnseen, tabsOf, useSites } from "@thock/workbench/features/site/store";
import { isClaudeArtifact, webPage } from "@thock/workbench/features/site/web-page";
import { siteInChat } from "@thock/chat/features/chat/site-in-chat";
import tauri from "../../../src-tauri/tauri.conf.json";
import { SitePanel } from "./SitePanel";
import { inFrontOf } from "./use-site-place";

const host = vi.hoisted(() => ({ linux: false, external: [] as string[], news: new Set<(state: unknown) => void>(), tabs: new Set<(tab: unknown) => void>() }));
vi.mock("@thock/ipc/platform", async (original) => ({
  ...(await original<object>()),
  get IS_LINUX() {
    return host.linux;
  },
  isWeb: false,
  openExternal: (url: string) => void host.external.push(url),
}));
vi.mock("@thock/ipc/events", async (original) => ({
  ...(await original<object>()),
  listenSiteView: async (cb: (state: unknown) => void) => {
    host.news.add(cb);
    return () => void host.news.delete(cb);
  },
  listenSiteNewTab: async (cb: (tab: unknown) => void) => {
    host.tabs.add(cb);
    return () => void host.tabs.delete(cb);
  },
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("which addresses open inside Kitsubi", () => {
  it("takes a site of this computer, however it is written", () => {
    const site = "http://localhost:5173/";
    for (const text of ["5173", ":5173", "localhost:5173", " http://localhost:5173 ", "http://0.0.0.0:5173", "http://[::1]:5173/", "http://[::]:5173"]) {
      expect(localSite(text)).toBe(site);
    }
    expect(localSite(":5173/cart?a=1")).toBe("http://localhost:5173/cart?a=1");
    expect(localSite("127.0.0.1:8080")).toBe("http://127.0.0.1:8080/");
  });

  it("refuses everything else, and Kitsubi itself", () => {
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

describe("pages of the web", () => {
  it("takes an https address, however it is written", () => {
    expect(webPage("claude.ai")).toBe("https://claude.ai/");
    expect(webPage(" https://claude.ai/artifact/abc#page-x ")).toBe("https://claude.ai/artifact/abc#page-x");
    expect(webPage("example.com:8443/a?b=c")).toBe("https://example.com:8443/a?b=c");
  });

  it("refuses everything else", () => {
    for (const text of [
      "", "hello", "how do I", "http://example.com", "https://user:pass@example.com", "file:///etc/passwd", "javascript:alert(1)",
      "tauri://localhost", "asset://localhost/etc", "data:text/html,x", "https://localhost", "10.0.0.1", "https://192.168.1.1/",
    ]) expect(webPage(text), text).toBeNull();
  });

  it("takes a site of this computer with a name of its own, and no name of Kitsubi's", () => {
    for (const text of ["http://shop.localhost", "shop.localhost", " http://shop.localhost/ "]) {
      expect(webPage(text), text).toBe("http://shop.localhost/");
    }
    expect(webPage("api.shop.localhost:8080/a?b=c")).toBe("http://api.shop.localhost:8080/a?b=c");
    expect(webPage("https://shop.localhost/")).toBe("https://shop.localhost/");
    for (const text of ["http://tauri.localhost", "http://ipc.localhost/x", "http://asset.localhost/etc/passwd", "http://thock-preview.localhost", "http://user:pass@shop.localhost", "http://shop.localhost.example.com"]) {
      expect(webPage(text), text).toBeNull();
    }
  });

  it("a link to such a site opens here where the panel can, else in the system browser", () => {
    host.external = [];
    useSites.setState({ byProject: {}, project: null, requests: 0, shown: null });
    host.linux = true;
    expect(useSites.getState().open("http://shop.localhost/", "/ws")).toBe(true);
    host.linux = false;
    expect(openLink("http://shop.localhost/")).toBe(false);
    expect(host.external).toEqual(["http://shop.localhost/"]);
  });

  it("knows what Claude published", () => {
    for (const url of ["https://claude.ai/artifact/abc?x=1", "https://claude.ai/code/artifact/45c1-08", "https://claude.ai/public/artifacts/abc"]) {
      expect(isClaudeArtifact(url), url).toBe(true);
    }
    for (const url of ["https://claude.ai/", "https://claude.ai/artifact/", "https://claude.ai.example.com/artifact/abc", "http://claude.ai/artifact/abc", "https://example.com/https://claude.ai/artifact/abc"]) {
      expect(isClaudeArtifact(url), url).toBe(false);
    }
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
  const render = (visible = true, workspacePath = "/ws") =>
    act(async () => {
      root.render(<SitePanel workspacePath={workspacePath} visible={visible} onClose={() => {}} />);
    });
  const frame = () => container.querySelector("iframe");
  const button = (label: RegExp) => [...container.querySelectorAll("button")].find((b) => label.test(b.getAttribute("aria-label") ?? b.textContent ?? ""));
  const press = (target: Element | null | undefined) => act(async () => (target as HTMLElement).click());
  const add = () => container.querySelector<HTMLButtonElement>('button[aria-label="New tab"]');
  const strip = () => [...container.querySelectorAll('[role="tab"]')];
  const shownTab = () => container.querySelector('[role="tab"][aria-selected="true"]')?.textContent;
  const siteOf = () => activeTab(tabsOf(useSites.getState(), "/ws"))?.url;
  beforeEach(() => {
    host.linux = false;
    host.external = [];
    container = document.body.appendChild(document.createElement("div"));
    root = createRoot(container);
    useSites.setState({ byProject: {}, project: null, requests: 0, shown: null });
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

  it("loads nothing until it is looked at; hidden and shown again, the site is the same", async () => {
    useSites.getState().open("5173", "/ws");
    await render(false);
    expect(frame()).toBeNull();
    useSites.setState({ byProject: {} });
    await render();
    expect(frame()).toBeNull();
    await go("5173");
    expect(frame()!.src).toBe("http://localhost:5173/");
    expect(useSites.getState().shown).toBe("/ws");
    const site = frame();
    await render(false);
    expect(site!.closest("[hidden]")).not.toBeNull();
    expect(useSites.getState().shown).toBeNull();
    // A tab asked for while hidden waits too.
    await act(async () => void useSites.getState().open("4321", "/ws"));
    expect(container.querySelectorAll("iframe")).toHaveLength(1);
    await render();
    expect(container.querySelectorAll("iframe")).toHaveLength(2);
    expect(frame()).toBe(site);
    expect(site!.closest("[hidden]")).toBeNull();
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

  it("keeps a site for each tab: another one leaves the first as it was", async () => {
    await render();
    expect(strip()).toHaveLength(0);
    await go("5173");
    const first = frame()!;
    await press(add());
    expect(strip()).toHaveLength(2);
    expect(container.querySelector("input")!.value).toBe("");
    // An empty tab is enough.
    expect(add()!.disabled).toBe(true);
    await go("4321");
    expect([...container.querySelectorAll("iframe")].map((one) => one.src)).toEqual(["http://localhost:5173/", "http://localhost:4321/"]);
    await press(strip()[0]);
    expect(container.querySelector("input")!.value).toBe("localhost:5173");
    expect(frame()).toBe(first);
    expect(first.closest(".invisible")).toBeNull();
    // Asked for again from the chat: the tab that has it, not one more.
    await act(async () => void useSites.getState().open("localhost:4321", "/ws"));
    expect(strip()).toHaveLength(2);
    expect(shownTab()).toBe("localhost:4321");
  });

  it("closing a tab shows its neighbour, and the last one leaves the panel empty", async () => {
    for (const port of ["1111", "2222", "3333"]) useSites.getState().open(port, "/ws");
    await render();
    // Only what was looked at is loaded.
    expect(container.querySelectorAll("iframe")).toHaveLength(1);
    await press(strip()[1]);
    await press(button(/(close|chiudi) localhost:2222/i));
    expect(shownTab()).toBe("localhost:3333");
    await press(button(/(close|chiudi) localhost:1111/i));
    expect(shownTab()).toBe("localhost:3333");
    await press(button(/(close|chiudi) localhost:3333/i));
    expect(strip()).toHaveLength(0);
    expect(frame()).toBeNull();
  });

  it("the tabs of a project are its own", () => {
    useSites.getState().open("1111", "/ws");
    useSites.getState().open("2222", "/other");
    expect(tabsOf(useSites.getState(), "/ws").list.map((tab) => tab.url)).toEqual(["http://localhost:1111/"]);
  });

  it("has a section for each project with pages, reachable from any of them", async () => {
    const sections = () => [...container.querySelectorAll('[role="group"][aria-label="Projects"] button')];
    const show = (project: string) => act(async () => root.render(<SitePanel workspacePath="/code/shop" browserProject={project} visible onClose={() => {}} />));
    useSites.getState().open("1111", "/code/shop");
    await show("/code/shop");
    expect(sections()).toEqual([]);
    await act(async () => void useSites.getState().openBehind("2222", "/code/blog"));
    expect(sections().map((each) => [each.textContent, each.getAttribute("aria-pressed")])).toEqual([["shop", "true"], ["blog", "false"]]);
    expect(sections()[1].querySelector('[role="img"][aria-label="New page"]')).not.toBeNull();
    const first = frame();
    await press(sections()[1]);
    expect(useSites.getState().project).toBe("/code/blog");
    await show("/code/blog");
    expect(shownTab()).toBe("localhost:2222");
    // The page of the other project goes on, out of sight.
    expect(first!.isConnected).toBe(true);
    expect(hasUnseen(useSites.getState())).toBe(false);
  });

  it("the project on screen has its section also with no page yet", async () => {
    useSites.getState().open("1111", "/code/shop");
    await act(async () => root.render(<SitePanel workspacePath="/code/blog" browserProject="/code/shop" visible onClose={() => {}} />));
    expect([...container.querySelectorAll('[role="group"][aria-label="Projects"] button')].map((each) => each.textContent)).toEqual(["shop", "blog"]);
  });

  describe("with a page of the web (Linux)", () => {
    const page = "https://claude.ai/artifact/abc";
    const calls: string[] = [];
    const places: [number, boolean][] = [];
    const closed: number[] = [];
    const warm: boolean[] = [];
    /** Past the half second in which a question takes no click. */
    const later = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 520)));
    const place = () => container.querySelector<HTMLElement>("[data-web-page]");
    let id = 0;
    const news = (state: Partial<SiteViewState>) =>
      act(async () => host.news.forEach((tell) => tell({ view: id, url: page, title: "", loading: false, ready: true, failed: false, canGoBack: false, progress: 100, ...state })));
    const asksForTab = (url: string, front: boolean, view = id) => act(async () => host.tabs.forEach((tell) => tell({ view, url, front })));
    beforeEach(() => {
      host.linux = true;
      calls.length = places.length = closed.length = warm.length = 0;
      vi.spyOn(ipc, "siteViewOpen").mockImplementation(async (view, url) => {
        id = view;
        calls.push(`open ${url}`);
      });
      vi.spyOn(ipc, "siteViewWarm").mockImplementation(async (on) => {
        warm.push(on);
        calls.push(`warm ${on}`);
      });
      vi.spyOn(ipc, "siteViewPlace").mockImplementation(async (view, area, inFront) => {
        places.push([view, area !== null]);
        calls.push(area ? `place ${area.width}x${area.height} ${inFront.length}` : "hide");
      });
      vi.spyOn(ipc, "siteViewGo").mockImplementation(async (_, step) => void calls.push(step));
      vi.spyOn(ipc, "siteViewClose").mockImplementation(async (view) => {
        closed.push(view);
        calls.push("close");
      });
      vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(700, 80, 600, 500));
      document.elementFromPoint ??= () => null;
      vi.spyOn(document, "elementFromPoint").mockImplementation(() => place());
      vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} });
    });
    afterEach(async () => {
      await act(async () => root.unmount());
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
    });

    it("gives it a view of its own, never a frame, and shows it once it draws", async () => {
      await render();
      await go("claude.ai/artifact/abc");
      expect(frame()).toBeNull();
      await news({ ready: false, loading: true });
      expect(calls).toEqual(["warm true", `open ${page}`, "warm false"]);
      await news({});
      expect(calls).toEqual(["warm true", `open ${page}`, "warm false", "place 600x500 0"]);
      expect(container.querySelector('[role="status"]')).toBeNull();
    });

    it("gives one to a site of this computer too, so it can sign in and an agent can read it", async () => {
      await render();
      await go("5173");
      expect(frame()).toBeNull();
      expect(calls).toContain("open http://localhost:5173/");
      await news({ url: "http://localhost:5173/", ready: false, failed: true });
      expect(container.querySelector('[role="status"]')!.textContent).toContain("localhost:5173 does not answer");
      await press(add());
      await go("127.0.0.1:8080/a");
      expect(calls).toContain("open http://127.0.0.1:8080/a");
    });

    it("says so when a site of this computer takes the call and never answers; a page of the web has its time", async () => {
      const silence = () => container.querySelector('[role="status"]')?.textContent ?? "";
      await render();
      vi.useFakeTimers();
      try {
        await go("5173");
        await news({ url: "http://localhost:5173/", ready: false, loading: true, progress: 10 });
        await act(async () => vi.advanceTimersByTime(6100));
        expect(silence()).toContain("localhost:5173 does not answer");
        await news({ url: "http://localhost:5173/" });
        expect(silence()).toBe("");
        await go("claude.ai/artifact/abc");
        await act(async () => vi.advanceTimersByTime(6100));
        expect(silence()).not.toContain("does not");
      } finally {
        vi.useRealTimers();
      }
    });

    it("asked for again, by a link or an agent, it is loaded in its own view: what it keeps in the session stays", async () => {
      await render();
      await go("5173");
      await news({ url: "http://localhost:5173/" });
      calls.length = 0;
      const { open, reload } = useSites.getState();
      await act(async () => void open("http://localhost:5173/", "/ws"));
      expect(calls).toEqual(["reload"]);
      await act(async () => reload(tabsOf(useSites.getState(), "/ws").active!, "/ws"));
      expect(calls).toEqual(["reload", "reload"]);
    });

    it("says how much of the page has arrived, also when it is loaded again", async () => {
      const bar = () => container.querySelector('[role="progressbar"]');
      await render();
      expect(bar()).toBeNull();
      await go("claude.ai/artifact/abc");
      await news({ ready: false, loading: true, progress: 40 });
      expect(bar()!.getAttribute("aria-valuenow")).toBe("40");
      expect(bar()!.getAttribute("aria-label")).toContain("claude.ai");
      await news({});
      expect(bar()).toBeNull();
      await news({ loading: true, progress: 0 });
      expect(bar()).not.toBeNull();
      await news({ loading: true, failed: true });
      expect(bar()).toBeNull();
    });

    it("keeps an engine ready only while an empty tab is on screen", async () => {
      await render();
      expect(warm).toEqual([true]);
      await go("localhost:5173");
      expect(warm.at(-1)).toBe(false);
      await press(button(/new tab|nuova scheda/i));
      expect(warm.at(-1)).toBe(true);
      await act(async () => root.unmount());
      expect(warm.at(-1)).toBe(false);
      root = createRoot(container);
    });

    it("lets the engine go when an empty tab is left for a page that is already open", async () => {
      useSites.getState().open(page, "/ws");
      await render();
      await news({});
      await press(button(/new tab|nuova scheda/i));
      expect(warm.at(-1)).toBe(true);
      await press(strip()[0]);
      expect(siteOf()).toBe(page);
      expect(warm.at(-1)).toBe(false);
      await press(button(/new tab|nuova scheda/i));
      expect(warm.at(-1)).toBe(true);
      await act(async () => useSites.getState().close(tabsOf(useSites.getState(), "/ws").active!, "/ws"));
      expect(siteOf()).toBe(page);
      expect(warm.at(-1)).toBe(false);
    });

    it("an agent reads its site only after a yes, which the header takes back", async () => {
      useReaders.setState({ byProject: {}, always: {} });
      useSites.getState().open(page, "/ws");
      await render();
      await news({});
      const said = () => consentOf(useReaders.getState(), "/ws", "https://claude.ai");
      const question = () => container.querySelector('[role="group"][aria-label*="claude.ai"]');
      expect(question()).toBeNull();
      expect(button(/agents can|agents cannot/i)).toBeUndefined();
      expect(viewOfTab(tabsOf(useSites.getState(), "/ws").active!)).toBe(id);
      await act(async () => void useReaders.getState().ask("/ws", "https://claude.ai"));
      expect(question()).not.toBeNull();
      await later();
      await press(button(/^don't allow$/i));
      expect([said(), question()]).toEqual(["denied", null]);
      expect(document.activeElement).toBe(button(/agents cannot read claude\.ai/i));
      await press(button(/agents cannot read claude\.ai/i));
      expect(said()).toBe("allowed");
      expect(button(/agents can read claude\.ai/i)!.getAttribute("aria-pressed")).toBe("true");
      await news({ url: "https://example.com/" });
      expect(button(/agents can/i)).toBeUndefined();
    });

    it("an agent uses its site only after a yes of its own, in place of the one to read", async () => {
      useReaders.setState({ byProject: {}, uses: {}, always: {}, acting: {}, stopped: {} });
      useSites.getState().open(page, "/ws");
      await render();
      await news({});
      const site = "https://claude.ai";
      const questions = () => [...container.querySelectorAll('[role="group"][aria-label*="claude.ai"]')].map((each) => each.getAttribute("aria-label"));
      await act(async () => {
        useReaders.getState().ask("/ws", site);
        useReaders.getState().askUse("/ws", site);
      });
      expect(questions()).toEqual([expect.stringMatching(/use claude\.ai/i)]);
      await later();
      await press(button(/^until i close kitsubi$/i));
      expect(questions()).toEqual([]);
      expect([useReaders.getState().uses["/ws"][site], consentOf(useReaders.getState(), "/ws", site)]).toEqual(["allowed", "allowed"]);
      expect(document.activeElement).toBe(button(/agents can use claude\.ai/i));
      await press(button(/agents can use claude\.ai/i));
      expect(useReaders.getState().uses["/ws"][site]).toBe("denied");
      expect(button(/agents can read claude\.ai/i)).toBeDefined();
    });

    it("a yes for good holds in every project, and the header takes it back", async () => {
      const saved = vi.spyOn(ipc, "setAppSite").mockResolvedValue();
      vi.spyOn(ipc, "stopSiteAct").mockResolvedValue();
      useReaders.setState({ byProject: {}, uses: {}, always: {}, acting: {}, stopped: {} });
      useSites.getState().open(page, "/ws");
      await render();
      await news({});
      const site = "https://claude.ai";
      const said = (project: string) => [consentOf(useReaders.getState(), project, site), useConsentOf(useReaders.getState(), project, site)];
      const question = () => container.querySelector('[role="group"][aria-label*="claude.ai"]');
      await act(async () => void useReaders.getState().askUse("/ws", site));
      await later();
      saved.mockRejectedValueOnce(new Error("disk full"));
      await press(button(/^always$/i));
      expect(question()!.querySelector("[role=alert]")!.textContent).toContain("disk full");
      expect(said("/ws")).toEqual([null, "asked"]);
      await press(button(/^always$/i));
      expect(saved).toHaveBeenLastCalledWith(site, "use");
      expect(question()).toBeNull();
      expect([said("/ws"), said("/other")]).toEqual([["allowed", "allowed"], ["allowed", "allowed"]]);
      expect(document.activeElement).toBe(button(/agents can always use claude\.ai/i));

      await press(button(/agents can always use claude\.ai/i));
      expect(saved).toHaveBeenLastCalledWith(site, "read");
      expect([said("/ws"), said("/other")]).toEqual([["allowed", "denied"], ["allowed", null]]);
      // Not saved: it holds now, and the user knows it will not last.
      saved.mockRejectedValueOnce(new Error("disk full"));
      await press(button(/agents can always read claude\.ai/i));
      expect(saved).toHaveBeenLastCalledWith(site, null);
      expect(said("/ws")).toEqual(["denied", "denied"]);
      expect([...container.querySelectorAll("[role=alert]")].map((each) => each.textContent).join()).toContain("disk full");
      // The header gives it back for this time only.
      await press(button(/agents cannot read claude\.ai/i));
      expect(saved).toHaveBeenCalledTimes(4);
      expect(useReaders.getState().always).toEqual({});
      // Still in the settings, it is taken out with the next no.
      await press(button(/agents can read claude\.ai/i));
      expect([saved.mock.calls.length, saved.mock.lastCall]).toEqual([5, [site, null]]);
      // And the line under the header gives it for good again.
      expect(button(/^always$/i)).toBeUndefined();
      await press(button(/agents cannot read claude\.ai/i));
      expect(container.textContent).toContain("Allowed until you close Kitsubi.");
      await press(button(/^always$/i));
      expect(useReaders.getState().always).toEqual({ [site]: "read" });
      expect(document.activeElement).toBe(button(/agents can always read claude\.ai/i));
      expect(container.textContent).not.toContain("Allowed until you close Kitsubi.");
    });

    it("takes no click meant for the question before, and a no said meanwhile wins over a yes for good", async () => {
      const saved = vi.spyOn(ipc, "setAppSite").mockResolvedValue();
      useReaders.setState({ byProject: {}, uses: {}, always: {}, acting: {}, stopped: {} });
      useSites.getState().open(page, "/ws");
      await render();
      await news({});
      const site = "https://claude.ai";
      await act(async () => void useReaders.getState().ask("/ws", site));
      await later();
      await act(async () => void useReaders.getState().askUse("/ws", site));
      await press(button(/^always$/i));
      expect(saved).not.toHaveBeenCalled();
      let written = () => {};
      saved.mockImplementationOnce(() => new Promise((resolve) => (written = resolve)));
      await later();
      await press(button(/^always$/i));
      await press(button(/^don't allow$/i));
      expect(useReaders.getState().uses["/ws"][site]).toBe("asked");
      // The no comes from the card over the message field.
      await act(async () => useReaders.getState().answerUse("/ws", site, false));
      await act(async () => written());
      expect(saved).toHaveBeenLastCalledWith(site, null);
      expect([useReaders.getState().always, useReaders.getState().uses["/ws"][site]]).toEqual([{}, "denied"]);
    });

    it("a yes taken back stops what is being done", async () => {
      const stopped = vi.spyOn(ipc, "stopSiteAct").mockResolvedValue();
      stopped.mockClear();
      const site = "https://claude.ai";
      const readers = () => useReaders.getState();
      const back = [() => readers().answerUse("/ws", site, false), () => readers().answer("/ws", site, false), () => readers().forget(), () => readers().forgetUses()];
      for (const [at, takeBack] of back.entries()) {
        useReaders.setState({ byProject: {}, uses: {}, always: {}, acting: {}, stopped: {} });
        readers().answerUse("/ws", site, true);
        expect(stopped).toHaveBeenCalledTimes(at);
        takeBack();
        expect(stopped).toHaveBeenCalledTimes(at + 1);
      }
      // A no to a question stops nothing: nothing was allowed.
      readers().askUse("/ws", site);
      readers().answerUse("/ws", site, false);
      readers().forget();
      expect(stopped).toHaveBeenCalledTimes(back.length);
    });

    it("shows what an agent does in the page, with a way to stop it", async () => {
      const stopped = vi.spyOn(ipc, "stopSiteAct").mockResolvedValue();
      useReaders.setState({ byProject: {}, uses: {}, always: {}, acting: {}, stopped: {} });
      useSites.getState().open(page, "/ws");
      await render();
      await news({});
      expect(button(/^stop$/i)).toBeUndefined();
      vi.useFakeTimers();
      try {
        await act(async () => useReaders.getState().act("/ws", "https://claude.ai", "type"));
        expect(container.textContent).toContain("An agent is writing on claude.ai");
        await act(async () => vi.advanceTimersByTime(20_000));
        await act(async () => useReaders.getState().act("/ws", "https://claude.ai", "click"));
        await act(async () => vi.advanceTimersByTime(20_000));
        expect(container.textContent).toContain("clicking");
        await act(async () => vi.advanceTimersByTime(11_000));
        expect(button(/^stop$/i)).toBeUndefined();
        await act(async () => useReaders.getState().act("/ws", "https://claude.ai", "click"));
      } finally {
        vi.useRealTimers();
      }
      button(/^stop$/i)!.focus();
      await press(button(/^stop$/i));
      expect(stopped).toHaveBeenCalledTimes(1);
      expect(useReaders.getState().stopped["/ws"]).toBe(true);
      expect(document.activeElement).toBe(button(/let it go on/i));
      await press(button(/let it go on/i));
      expect(useReaders.getState().stopped["/ws"]).toBeUndefined();
      expect(button(/let it go on/i)).toBeUndefined();
      stopped.mockRestore();
    });

    it("another address in its tab closes it, and never before the next one opens", async () => {
      useSites.getState().open(page, "/ws");
      await render();
      await news({});
      calls.length = 0;
      await go("claude.ai/artifact/def");
      expect(calls.filter((call) => /open|close/.test(call))).toEqual(["close", "open https://claude.ai/artifact/def"]);
    });

    it("ignores news of a page that is gone", async () => {
      useSites.getState().open(page, "/ws");
      await render();
      await news({ view: id - 1, url: "https://claude.ai/old" });
      expect(siteOf()).toBe(page);
      expect(calls).toEqual([`open ${page}`, "warm false"]);
    });

    it("follows its links in the address, without loading it again", async () => {
      useSites.getState().open(page, "/ws");
      await render();
      expect(button(/back|indietro/i)!.disabled).toBe(true);
      await news({ url: "https://claude.ai/login", canGoBack: true });
      expect(container.querySelector("input")!.value).toBe("claude.ai/login");
      expect(calls.filter((call) => call.startsWith("open"))).toHaveLength(1);
      await act(async () => button(/back|indietro/i)!.click());
      await act(async () => button(/reload|ricarica/i)!.click());
      expect(calls.slice(-2)).toEqual(["back", "reload"]);
    });

    it("steps aside and says so when it does not open", async () => {
      useSites.getState().open(page, "/ws");
      await render();
      await news({});
      await news({ failed: true });
      expect(calls.at(-1)).toBe("hide");
      expect(container.querySelector('[role="status"]')!.textContent).toContain("claude.ai");
    });

    it("leaves in front what Kitsubi draws over it", async () => {
      useSites.getState().open(page, "/ws");
      await render();
      await news({});
      const menu = document.body.appendChild(document.createElement("div"));
      menu.setAttribute("data-radix-popper-content-wrapper", "");
      expect(inFrontOf(place()!, new DOMRect(0, 0, 1400, 900))).toHaveLength(1);
      // Elsewhere on screen it is not in the way.
      expect(inFrontOf(place()!, new DOMRect(0, 0, 100, 60))).toHaveLength(0);
      await vi.waitFor(() => expect(calls.at(-1)).toBe("place 600x500 1"));
      menu.remove();
      await vi.waitFor(() => expect(calls.at(-1)).toBe("place 600x500 0"));
    });

    it("leaves in front a panel that covers it by a hair", async () => {
      useSites.getState().open(page, "/ws");
      await render();
      const at = new DOMRect(700, 80, 600, 500);
      const panel = document.body.appendChild(document.createElement("div"));
      panel.setAttribute("data-shell-panel", "changes");
      panel.style.zIndex = "31";
      const glass = panel.appendChild(document.createElement("section"));
      glass.setAttribute("data-panel-glass", "");
      const over = (left: number, width: number) => {
        glass.getBoundingClientRect = () => new DOMRect(left, 60, width, 700);
        return inFrontOf(place()!, at);
      };
      // With the edge line, drawn outside its box.
      for (const covered of [1, 13]) expect(over(88, 612 + covered)).toEqual([new DOMRect(87, 59, 614 + covered, 702)]);
      expect(over(80, 612)).toEqual([]);
      // Hidden, or under the panel of the page.
      expect(over(0, 0)).toEqual([]);
      panel.style.zIndex = "-1";
      expect(over(88, 625)).toEqual([]);
      panel.remove();
    });

    it("another tab keeps the page open behind, without a place", async () => {
      useSites.getState().open(page, "/ws");
      await render();
      await news({ title: "Report" });
      const first = id;
      expect(shownTab()).toBe("Report");
      await act(async () => void useSites.getState().open("https://claude.ai/artifact/def", "/ws"));
      expect(id).not.toBe(first);
      expect(closed).toEqual([]);
      expect(places.at(-1)).toEqual([first, false]);
      await news({ url: "https://claude.ai/artifact/def" });
      expect(places.at(-1)).toEqual([id, true]);
      // News of the page behind changes its own tab only.
      await news({ view: first, title: "Report 2" });
      expect(strip().map((tab) => tab.textContent)).toEqual(["Report 2", "claude.ai/artifact/def"]);
      expect(container.querySelector("input")!.value).toBe("claude.ai/artifact/def");
      const second = id;
      await press(strip()[0]);
      expect(places.slice(-2)).toEqual([[second, false], [first, true]]);
      expect(calls.filter((call) => call.startsWith("open"))).toHaveLength(2);
      await press(button(/(close|chiudi) report 2/i));
      expect(closed).toEqual([first]);
      expect(places.at(-1)).toEqual([second, true]);
    });

    it("a link to a new tab opens one beside its page; one behind waits to be looked at", async () => {
      useSites.getState().open(page, "/ws");
      await render();
      await news({});
      const first = id;
      await asksForTab("https://example.com/behind", false);
      expect(strip()).toHaveLength(2);
      expect(siteOf()).toBe(page);
      expect(calls.filter((call) => call.startsWith("open"))).toHaveLength(1);
      await asksForTab("https://example.com/front", true);
      expect(siteOf()).toBe("https://example.com/front");
      expect(strip()[1].textContent).toBe("example.com/front");
      expect(calls.filter((call) => call.startsWith("open"))).toHaveLength(2);
      // Neither an address the panel refuses nor a page that is gone.
      await asksForTab("https://user:pass@example.com/", true, first);
      await asksForTab("https://example.com/late", true, 9999);
      expect(strip()).toHaveLength(3);
    });

    it("hiding the panel keeps the pages open, out of sight and silent", async () => {
      useSites.getState().open(page, "/ws");
      await render();
      const first = id;
      await news({});
      await act(async () => void useSites.getState().open("https://claude.ai/artifact/def", "/ws"));
      const second = id;
      await news({ url: "https://claude.ai/artifact/def" });
      calls.length = 0;
      await render(false);
      expect(places.at(-1)).toEqual([second, false]);
      expect(calls.filter((call) => call === "mute")).toHaveLength(2);
      await render();
      expect(places.at(-1)).toEqual([second, true]);
      expect(calls.filter((call) => call === "unmute")).toHaveLength(2);
      expect(calls.some((call) => call.startsWith("open"))).toBe(false);
      expect(closed).toEqual([]);
      await press(button(/(close|chiudi) claude\.ai\/artifact\/abc/i));
      expect(closed).toEqual([first]);
    });

    it("another project hides its pages without closing them; only the last four keep theirs", async () => {
      const views: number[] = [];
      for (const path of ["/ws", "/b", "/a", "/d"]) {
        useSites.getState().open(page, path);
        await render(true, path);
        await news({});
        views.push(id);
      }
      expect(places.at(-1)).toEqual([views[3], true]);
      calls.length = 0;
      await render();
      expect(calls.some((call) => /open|close/.test(call))).toBe(false);
      expect(places.at(-1)).toEqual([views[0], true]);
      // "/b" is the one looked at the longest ago.
      useSites.getState().open(page, "/c");
      await render(true, "/c");
      expect(closed).toEqual([views[1]]);
    });

    it("stays as it was while the conversations of the project change", async () => {
      useSites.getState().open(page, "/ws");
      const show = (chat: string) => act(async () => root.render(<SitePanel workspacePath="/ws" browserProject="/ws" chat={chat} visible onClose={() => {}} />));
      await show("claude:one");
      const first = id;
      await news({});
      calls.length = 0;
      await show("claude:new");
      await show("codex:two");
      expect(places.at(-1)).toEqual([first, true]);
      expect(calls.some((call) => /open|close/.test(call))).toBe(false);
    });

    it("a page that came from behind is marked, and loads only when it is looked at", async () => {
      useSites.getState().open(page, "/ws");
      await render();
      await news({});
      calls.length = 0;
      await act(async () => void useSites.getState().openBehind("https://example.com/new", "/ws"));
      const mark = () => container.querySelector('[role="tab"] [role="img"][aria-label="New page"]');
      expect(mark()?.closest('[role="tab"]')?.getAttribute("aria-selected")).toBe("false");
      expect(siteOf()).toBe(page);
      expect(calls.some((call) => call.startsWith("open"))).toBe(false);
      await press(strip()[1]);
      expect(mark()).toBeNull();
      expect(hasUnseen(useSites.getState(), "/ws")).toBe(false);
      expect(calls.filter((call) => call.startsWith("open"))).toHaveLength(1);
    });

    it("a page from behind does not fill the empty Browser being looked at", async () => {
      await render();
      await act(async () => void useSites.getState().openBehind(page, "/ws"));
      expect(siteOf()).toBeUndefined();
      expect(container.querySelector("input")!.value).toBe("");
      expect(calls).toEqual(["warm true"]);
      expect(hasUnseen(useSites.getState(), "/ws")).toBe(true);
      await press(strip()[0]);
      expect(siteOf()).toBe(page);
      expect(hasUnseen(useSites.getState(), "/ws")).toBe(false);
    });

    it("remembers what Claude published, once and by its own name", async () => {
      usePublished.setState({ list: [] });
      openLink(`${page}?x=1`);
      openLink(page);
      const seen = () => usePublished.getState().list.map(({ url, title }) => ({ url, title }));
      expect(seen()).toEqual([{ url: page, title: "" }]);
      const tab = useSites.getState();
      tab.open(page, "/ws");
      tab.moved(activeTab(tabsOf(useSites.getState(), "/ws"))!.id, { url: page, title: "Moon" }, "/ws");
      expect(seen()).toEqual([{ url: page, title: "Moon" }]);
      expect(JSON.parse(localStorage.getItem(PUBLISHED_KEY)!)).toHaveLength(1);
    });

    it("a clicked link opens here, and outside with Ctrl or where the panel cannot show it", () => {
      const open = vi.spyOn(useSites.getState(), "open").mockImplementation((address) => address.startsWith("https:"));
      const plain = { ctrlKey: false, metaKey: false };
      const link = "https://example.com/a";
      expect(openLink(page, plain)).toBe(true);
      expect(openLink(link)).toBe(true);
      expect(host.external).toEqual([]);
      expect(openLink(link, { ...plain, ctrlKey: true })).toBe(false);
      expect(openLink(link, { ...plain, metaKey: true })).toBe(false);
      expect(open).toHaveBeenCalledTimes(2);
      expect(openLink("mailto:a@example.com", plain)).toBe(false);
      expect(host.external).toEqual([link, link, "mailto:a@example.com"]);
    });

    it("a link in Settings goes outside: they cover the panel", () => {
      const open = vi.spyOn(useSites.getState(), "open");
      window.location.hash = "#/settings?page=proxy";
      try {
        expect(openLink("https://example.com/a")).toBe(false);
      } finally {
        window.location.hash = "";
      }
      expect(open).not.toHaveBeenCalled();
      expect(host.external).toEqual(["https://example.com/a"]);
    });

    it("elsewhere than Linux it is not shown here", async () => {
      host.linux = false;
      expect(useSites.getState().open(page, "/ws")).toBe(false);
      await render();
      await go("claude.ai");
      expect(container.querySelector('[role="alert"]')).not.toBeNull();
      expect(calls).toEqual([]);
    });
  });
});
