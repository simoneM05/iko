import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "@thock/i18n";
import { ipc, type GithubRepo } from "@thock/ipc/ipc";
import { AddProjectDialog } from "./AddProjectDialog";

const shop: GithubRepo = { owner: "acme", name: "shop", description: "The store", private: true, updatedAt: "2026-12-01T10:00:00Z" };
const web: GithubRepo = { owner: "acme", name: "web" };

describe("Add a project", () => {
  let box: HTMLDivElement;
  let root: Root;
  const onClose = vi.fn();
  const onFolder = vi.fn();
  const onClone = vi.fn();
  const login = vi.spyOn(ipc, "ghLoginGet");
  const allow = vi.spyOn(ipc, "ghLoginSet");
  const repos = vi.spyOn(ipc, "githubRepos");
  const show = (open = true) => act(async () => root.render(<AddProjectDialog open={open} onClose={onClose} onFolder={onFolder} onClone={onClone} />));
  const dialog = () => document.querySelector<HTMLElement>("[role=dialog]")!;
  const press = (text: string) =>
    act(async () => [...document.querySelectorAll("button")].find((each) => each.textContent?.includes(text))!.click());
  const rows = () => [...document.querySelectorAll<HTMLElement>("[role=option]")];
  const type = (value: string) =>
    act(async () => {
      const field = dialog().querySelector("input")!;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, value);
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });

  beforeEach(async () => {
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    await i18n.changeLanguage("en");
    [onClose, onFolder, onClone].forEach((each) => each.mockReset());
    allow.mockReset().mockResolvedValue(undefined as never);
    login.mockReset().mockResolvedValue({ available: true, enabled: true } as never);
    repos.mockReset().mockResolvedValue([shop, web]);
    box = document.body.appendChild(document.createElement("div"));
    root = createRoot(box);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    box.remove();
    vi.unstubAllGlobals();
  });

  it("reads GitHub only once it is open and allowed", async () => {
    await show(false);
    expect(login).not.toHaveBeenCalled();
    expect(repos).not.toHaveBeenCalled();
    login.mockResolvedValue({ available: true, enabled: false } as never);
    await show();
    expect(dialog().textContent).toContain("Connect GitHub");
    expect(repos).not.toHaveBeenCalled();
    // The button asks first: nothing is allowed by it alone.
    await press("Connect GitHub");
    expect(allow).not.toHaveBeenCalled();
  });

  it("lists the user's repositories and clones the one pressed", async () => {
    await show();
    expect(rows().map((row) => row.querySelector("[data-row-label]")!.textContent)).toEqual(["shop", "web"]);
    expect(rows()[0].textContent).toContain("acme · The store");
    await type("store");
    expect(rows()).toHaveLength(1);
    await act(async () => rows()[0].click());
    expect(onClone).toHaveBeenCalledWith({ url: "https://github.com/acme/shop", name: "shop", from: "github.com/acme" });
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("understands a link also in the search, and says when GitHub could not be read", async () => {
    await show();
    await type("https://gitlab.com/other/tool");
    await act(async () => rows()[0].click());
    expect(onClone).toHaveBeenCalledWith({ url: "https://gitlab.com/other/tool", name: "tool", from: "gitlab.com/other" });
    await act(async () => root.unmount());
    root = createRoot(box);
    repos.mockRejectedValue("offline");
    await show();
    expect(rows()).toEqual([]);
    expect(dialog().querySelector("[role=status]")!.textContent).not.toBe("");
  });

  it("clones a link only when it is the address of a repository", async () => {
    await show();
    await press("Git link");
    await type("not a link");
    expect(dialog().textContent).toContain("This is not the address of a repository yet.");
    expect(dialog().querySelector("button[type=submit]")).toBeNull();
    await type("git@bitbucket.org:acme/shop.git");
    await vi.waitFor(() => expect(dialog().querySelector("button[type=submit]")).not.toBeNull());
    await act(async () => dialog().querySelector("form")!.requestSubmit());
    expect(onClone).toHaveBeenCalledWith({ url: "git@bitbucket.org:acme/shop.git", name: "shop", from: "bitbucket.org/acme" });
  });

  it("stays open when no folder was chosen", async () => {
    onFolder.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    await show();
    await press("Folder");
    expect(onClose).not.toHaveBeenCalled();
    await press("Folder");
    expect(onClose).toHaveBeenCalledOnce();
  });
});
