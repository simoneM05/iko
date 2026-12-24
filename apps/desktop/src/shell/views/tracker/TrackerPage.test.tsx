// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "@thock/i18n";

const ipc = vi.hoisted(() => ({
  gitGithubIssues: vi.fn(),
  gitGithubIssue: vi.fn(),
  gitGithubIssueSearch: vi.fn(),
  gitGithubIssueCreate: vi.fn(),
  gitGithubIssueUpdate: vi.fn(),
  gitGithubIssueComment: vi.fn(),
  gitGithubIssueRelation: vi.fn(),
  gitGithubChoices: vi.fn(),
  ghLoginGet: vi.fn(),
  ghLoginSet: vi.fn(),
}));
vi.mock("@thock/ipc/ipc", () => ({ ipc }));
// Avatars come from another module: no picture, the initial stays.
vi.mock("@thock/chat/features/chat/workspace-avatars", () => ({ useGithubAvatarUrl: () => null }));
vi.mock("@thock/ipc/platform", () => ({ openExternal: vi.fn() }));
import { EditorView } from "@codemirror/view";
import { issue } from "./test-issue";
// Loaded up front: the dialog asks for it lazily.
import "./MarkdownEditor";
import { TrackerPage } from "./TrackerPage";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const gh = (enabled: boolean, available = true) => ({ enabled, available, command: "gh auth token --hostname github.com", host: "api.github.com" });
const workspace = { id: "w", path: "/repo", name: "repo" } as never;
const other = { id: "o", path: "/other", name: "other" } as never;
let root: Root;
let host: HTMLDivElement;
const onWork = vi.fn();

async function render(path = "/repo") {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root.render(<TrackerPage workspaces={[workspace, other]} activePath={path} onWork={onWork} />));
}
const text = () => document.body.textContent ?? "";
const button = (name: string) => [...document.body.querySelectorAll("button")].filter((b) => b.textContent?.trim() === name).at(-1);
const named = (label: string, within: ParentNode = document.body) => within.querySelector<HTMLElement>(`[aria-label="${label}"]`);
const row = (n: number) => document.body.querySelector<HTMLElement>(`button[aria-label^="#${n} "]`)?.closest("li") ?? null;
const openIssue = (n: number) => act(async () => row(n)!.querySelector("button")!.click());
const dialog = () => document.body.querySelector<HTMLElement>("[role=dialog]")!;
/** A property's menu in the issue dialog, by its name. */
const property = (name: string) => [...dialog().querySelectorAll("button")].find((b) => b.textContent?.startsWith(`${name}:`));
const option = (name: string) => [...document.body.querySelectorAll<HTMLElement>("[role=option]")].find((o) => o.textContent?.endsWith(name));
const click = (el: HTMLElement | null | undefined) => act(async () => el!.click());
const type = async (input: Element | null, value: string) =>
  act(async () => {
    const proto = input instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype;
    Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(input, value);
    input!.dispatchEvent(new Event("input", { bubbles: true }));
  });
/** A Markdown field by its label: the comment when none is given. */
const editor = (label = "Write a comment (Markdown, Ctrl+Enter to send)") => EditorView.findFromDOM(named(label, dialog())!.closest<HTMLElement>(".cm-editor")!)!;
const write = (view: EditorView, text: string) => act(async () => view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text } }));
const key = (el: Element, name: string) =>
  act(async () => {
    el.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true }));
  });

beforeEach(async () => {
  vi.resetAllMocks();
  localStorage.clear();
  await i18n.changeLanguage("en");
  ipc.ghLoginSet.mockResolvedValue(undefined);
  ipc.ghLoginGet.mockResolvedValue(gh(false));
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe("Tracker: gh login", () => {
  it("asks before using gh, showing the command and the only host", async () => {
    ipc.gitGithubIssues.mockRejectedValue("github.err.not_found");
    await render();
    await act(async () => button("Use gh login")!.click());
    expect(ipc.ghLoginSet).not.toHaveBeenCalled();
    expect(text()).toContain("gh auth token --hostname github.com");
    expect(text()).toContain("api.github.com");
    ipc.ghLoginGet.mockResolvedValue(gh(true));
    await act(async () => button("Use gh login")!.click());
    expect(ipc.ghLoginSet).toHaveBeenCalledWith(true);
    expect(ipc.gitGithubIssues).toHaveBeenCalledTimes(2);
  });

  it("cancel leaves gh unused", async () => {
    ipc.gitGithubIssues.mockRejectedValue("github.err.not_found");
    await render();
    await act(async () => button("Use gh login")!.click());
    await act(async () => button("Cancel")!.click());
    expect(ipc.ghLoginSet).not.toHaveBeenCalled();
  });

  it("offers nothing to click when gh is not installed", async () => {
    ipc.ghLoginGet.mockResolvedValue(gh(false, false));
    ipc.gitGithubIssues.mockRejectedValue("github.err.not_found");
    await render();
    expect(button("Use gh login")).toBeUndefined();
    expect(text()).toContain("Repository not found, or private");
  });

  it("explains an organization's SSO refusal", async () => {
    ipc.ghLoginGet.mockResolvedValue(gh(true));
    ipc.gitGithubIssues.mockRejectedValue("github.err.gh_unauthorized");
    await render();
    expect(text()).toContain("authorize the token for the organization's SSO");
  });
});

const data = (relations = true) => ({
  repo: "o/r",
  relations,
  issues: [
    issue(1, { title: "The map", subTotal: 3, subDone: 1 }),
    issue(2, { title: "First step", parent: 1, closed: true }),
    issue(3, { title: "Second step", parent: 1, blockedBy: [4], labels: [{ name: "area: ui", color: "" }] }),
    issue(4, { title: "Blocker", parent: 1, assignees: ["me"] }),
    issue(9, { title: "Loose bug", labels: [{ name: "bug", color: "d73a4a" }] }),
  ],
});

describe("Tracker: views", () => {
  beforeEach(() => {
    ipc.gitGithubIssues.mockResolvedValue(data());
  });

  it("lists open work in rows under its status, and searches", async () => {
    await render();
    const headings = [...document.body.querySelectorAll("button[aria-expanded]")].map((b) => b.textContent);
    expect(headings).toEqual(expect.arrayContaining(["In progress1", "Ready2", "Blocked1"]));
    expect(row(3)!.textContent).toContain("Waits on#4");
    expect(row(9)!.textContent).toContain("Bug");
    // No kind, no word: "Issue" on every row said nothing.
    expect(row(4)!.textContent).not.toContain("No type");
    expect(text()).toMatch(/Updated at/);
    await type(document.body.querySelector("input[type=search]"), "#9");
    expect(row(9)).not.toBeNull();
    expect(row(3)).toBeNull();
  });

  it("says how many done issues are not shown, and shows them", async () => {
    await render();
    expect(row(2)).toBeNull();
    expect(text()).toContain("1 done issue not shown");
    await click(button("Show"));
    expect(row(2)).not.toBeNull();
    expect(text()).toContain("In progress, Ready, Blocked, Done");
    await click(named("Remove the Status filter"));
    expect(row(2)).toBeNull();
  });

  it("filters from one menu and lists what is active as removable chips", async () => {
    await render();
    await click(button("Filters"));
    const choice = [...document.body.querySelectorAll("label")].find((l) => l.textContent === "Bug1")!;
    await click(choice.querySelector<HTMLElement>("[role=checkbox]"));
    expect(row(9)).not.toBeNull();
    expect(row(3)).toBeNull();
    await click(named("Remove the Type filter"));
    expect(row(3)).not.toBeNull();
  });

  it("puts the same issues on the board, title first", async () => {
    localStorage.setItem("thock.tracker.view", "board");
    await render();
    expect(row(9)!.textContent).toBe("Loose bug#9Bug");
    expect(text()).not.toContain("By status");
  });

  it("lays out the map as what to start from and what follows", async () => {
    localStorage.setItem("thock.tracker.view", "map");
    await render();
    expect(text()).toContain("1 of 3 done");
    expect(row(4)!.textContent).toContain("unblocks 1");
    // #3 is drawn after #4: no need to say that it waits on it.
    expect(row(4)!.contains(row(3))).toBe(true);
    expect(row(3)!.textContent).not.toContain("aits on");
    expect(text()).toContain("Independent1");
    expect(row(9)).not.toBeNull();
    // Pointing at a card keeps its chain lit: here, all of it.
    const faded = () => document.body.querySelectorAll("[data-faded]").length;
    await act(async () => row(3)!.querySelector("button")!.focus());
    expect(faded()).toBe(0);
    // A filter hides cards, it does not move them: #4 stays to lead to #3.
    await type(document.body.querySelector("input[type=search]"), "#3");
    expect(row(4)!.contains(row(3))).toBe(true);
    expect(row(9)).toBeNull();
  });

  it("asks for the gh login when the map has no relations", async () => {
    localStorage.setItem("thock.tracker.view", "map");
    ipc.gitGithubIssues.mockResolvedValue(data(false));
    await render();
    expect(text()).toContain("The Map needs the gh login");
    expect(button("Use gh login")).toBeDefined();
  });

  it("keeps the issues on screen when a refresh fails", async () => {
    await render();
    ipc.gitGithubIssues.mockRejectedValue("github.err.network");
    await click(button("Refresh"));
    expect(row(9)).not.toBeNull();
    expect(document.body.querySelector("[role=alert]")!.textContent).toContain("Could not reach GitHub");
  });
});

// Issue #81: repositories with more open issues than one read holds.
describe("Tracker: more open issues than were read", () => {
  const partial = (over: object = {}) => ({ ...data(), openTotal: 1234, openPartial: true, openMore: true, ...over });
  const search = () => document.body.querySelector("input[type=search]");

  it("says the board is cut short and how many there are, and loads more on request", async () => {
    ipc.gitGithubIssues.mockResolvedValue(partial());
    await render();
    expect(ipc.gitGithubIssues).toHaveBeenLastCalledWith("/repo", 3);
    expect(text()).toContain("Showing 4 of 1234 open issues, the most recently updated.");
    ipc.gitGithubIssues.mockResolvedValue(partial({ issues: [...data().issues, issue(500, { title: "Older work" })] }));
    await click(button("Load more"));
    expect(ipc.gitGithubIssues).toHaveBeenLastCalledWith("/repo", 6);
    expect(row(500)).not.toBeNull();
    expect(text()).toContain("Showing 5 of 1234 open issues");
    // A refresh (also the one after every edit) keeps what was loaded.
    await click(button("Refresh"));
    expect(ipc.gitGithubIssues).toHaveBeenLastCalledWith("/repo", 6);
    expect(row(500)).not.toBeNull();
  });

  it("asks for the same pages again when loading more failed", async () => {
    ipc.gitGithubIssues.mockResolvedValue(partial());
    await render();
    ipc.gitGithubIssues.mockRejectedValue("github.err.rate_limited");
    await click(button("Load more"));
    expect(ipc.gitGithubIssues).toHaveBeenLastCalledWith("/repo", 6);
    expect(document.body.querySelector("[role=alert]")).not.toBeNull();
    expect(row(9)).not.toBeNull();
    ipc.gitGithubIssues.mockResolvedValue(partial());
    await click(button("Refresh"));
    expect(ipc.gitGithubIssues).toHaveBeenLastCalledWith("/repo", 3);
  });

  it("without a count or more to load, says only that there are more", async () => {
    ipc.gitGithubIssues.mockResolvedValue(partial({ relations: false, openTotal: null, openMore: false }));
    await render();
    expect(text()).toContain("Showing the 4 most recently updated open issues; the repository has more.");
    expect(button("Load more")).toBeUndefined();
    // No login, no GitHub search to point to.
    expect(text()).not.toContain("Searching on GitHub");
  });

  it("says nothing when every open issue was read", async () => {
    ipc.gitGithubIssues.mockResolvedValue({ ...data(), openTotal: 4, openPartial: false, openMore: false });
    await render();
    expect(text()).not.toContain("Showing");
    expect(button("Load more")).toBeUndefined();
  });

  it("searches GitHub when the loaded issues match nothing, and keeps what it found", async () => {
    ipc.gitGithubIssues.mockResolvedValue(partial());
    // Found by its description, which the Tracker does not load.
    ipc.gitGithubIssueSearch.mockResolvedValue([issue(812, { title: "Pricing page" })]);
    await render();
    await type(search(), "invoice");
    expect(text()).toContain("No issue matches");
    await click(button("Search on GitHub"));
    expect(ipc.gitGithubIssueSearch).toHaveBeenCalledWith("/repo", "invoice");
    expect(row(812)).not.toBeNull();
    expect(text()).toContain("1 issue found on GitHub");
    expect(text()).toContain("Showing 5 of 1234");
    // A read that does not hold it keeps it: it may be open in the dialog.
    await click(button("Refresh"));
    expect(row(812)).not.toBeNull();
    // Other text: the search was for something else.
    await type(search(), "invoices");
    expect(row(812)).toBeNull();
    expect(button("Search on GitHub")).toBeDefined();
  });

  it("says when GitHub found nothing either, and why a search failed", async () => {
    ipc.gitGithubIssues.mockResolvedValue(data());
    ipc.gitGithubIssueSearch.mockResolvedValue([]);
    await render();
    await type(search(), "nowhere");
    await click(button("Search on GitHub"));
    expect(text()).toContain("GitHub found nothing either.");
    expect(button("Search on GitHub")).toBeUndefined();
    ipc.gitGithubIssueSearch.mockRejectedValue("github.err.rate_limited");
    await type(search(), "elsewhere");
    // The button stays disabled until the last search's spin finishes its lap.
    for (let i = 0; i < 50 && button("Search on GitHub")?.disabled; i++) {
      await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    }
    expect(button("Search on GitHub")?.disabled).toBe(false);
    await click(button("Search on GitHub"));
    expect(document.body.querySelector("[role=alert]")).not.toBeNull();
    expect(button("Search on GitHub")).toBeDefined();
  });

  it("offers no GitHub search without the login", async () => {
    ipc.gitGithubIssues.mockResolvedValue(data(false));
    await render();
    await type(search(), "invoice");
    expect(text()).toContain("No issue matches");
    expect(button("Search on GitHub")).toBeUndefined();
  });
});

describe("Tracker: issue dialog", () => {
  const detail = {
    number: 3,
    author: "me",
    createdAt: "2026-12-13T09:00:00Z",
    body: "## Plan\n\nDo **this**. ![shot](https://example.com/a.png)",
    comments: [{ author: "you", createdAt: "2026-12-14T09:00:00Z", body: "Agreed" }],
  };
  beforeEach(() => {
    ipc.ghLoginGet.mockResolvedValue(gh(true));
    ipc.gitGithubIssues.mockResolvedValue(data());
    ipc.gitGithubIssue.mockResolvedValue(detail);
    ipc.gitGithubIssueUpdate.mockResolvedValue(undefined);
    ipc.gitGithubIssueRelation.mockResolvedValue(undefined);
    ipc.gitGithubIssueComment.mockResolvedValue(undefined);
    ipc.gitGithubChoices.mockResolvedValue({
      labels: [{ name: "area: ui", color: "" }, { name: "bug", color: "" }],
      types: ["Task"],
      people: ["me", "you"],
    });
  });

  it("without gh shows text, relations and comments, nothing to edit", async () => {
    ipc.ghLoginGet.mockResolvedValue(gh(false));
    await render();
    await openIssue(3);
    expect(ipc.gitGithubIssue).toHaveBeenCalledWith("/repo", 3);
    for (const s of ["Second step", "Part of", "Waits on", "Agreed", "Read only"]) expect(dialog().textContent).toContain(s);
    expect([...dialog().querySelectorAll("h2")].map((h) => h.textContent)).toContain("Plan");
    expect(dialog().querySelector("[contenteditable=true]")).toBeNull();
    expect(property("Status")).toBeUndefined();
    // Pictures are links: opening an issue loads nothing by itself.
    expect(dialog().querySelector("img")).toBeNull();
    expect(dialog().textContent).toContain("[shot]");
  });

  it("renames by clicking the title, then reads GitHub again", async () => {
    await render();
    await openIssue(3);
    await click([...dialog().querySelectorAll("button")].find((b) => b.textContent === "Second step"));
    const input = () => dialog().querySelector<HTMLInputElement>('input[aria-label="Edit title"]');
    await type(input(), "Renamed step");
    const renamed = data();
    renamed.issues[2] = { ...renamed.issues[2], title: "Renamed step" };
    ipc.gitGithubIssues.mockResolvedValue(renamed);
    await act(async () => input()!.form!.requestSubmit());
    expect(ipc.gitGithubIssueUpdate.mock.calls).toEqual([["/repo", 3, { title: "Renamed step" }]]);
    expect(input()).toBeNull();
    expect(dialog().textContent).toContain("Renamed step");
    expect(ipc.gitGithubIssues).toHaveBeenCalledTimes(2);
  });

  it("Esc leaves the title alone and keeps the dialog open", async () => {
    await render();
    await openIssue(3);
    await click([...dialog().querySelectorAll("button")].find((b) => b.textContent === "Second step"));
    const input = dialog().querySelector('input[aria-label="Edit title"]')!;
    await type(input, "Oops");
    await key(input, "Escape");
    expect(dialog().querySelector('input[aria-label="Edit title"]')).toBeNull();
    expect(dialog().textContent).toContain("Second step");
    expect(ipc.gitGithubIssueUpdate).not.toHaveBeenCalled();
  });

  it("keeps the text being written when GitHub refuses it", async () => {
    ipc.gitGithubIssueUpdate.mockRejectedValue("github.err.forbidden");
    await render();
    await openIssue(3);
    await click(button("Edit description"));
    await write(editor("Description"), "New text");
    await click(button("Save"));
    expect(dialog().querySelector("[role=alert]")!.textContent).toContain("GitHub denied access");
    expect(editor("Description").state.doc.toString()).toBe("New text");
  });

  it("asks before dropping unsaved text", async () => {
    await render();
    await openIssue(3);
    await write(editor(), "Half a comm");
    await key(dialog(), "Escape");
    expect(dialog().textContent).toContain("You have unsaved text");
    await click(button("Keep writing"));
    expect(editor().state.doc.toString()).toBe("Half a comm");
    await key(dialog(), "Escape");
    await click(button("Discard"));
    expect(document.body.querySelector("[role=dialog]")).toBeNull();
  });

  it("comments, and shows the comment at once", async () => {
    await render();
    await openIssue(3);
    await write(editor(), "On it");
    await click(button("Comment"));
    expect(ipc.gitGithubIssueComment).toHaveBeenCalledWith("/repo", 3, "On it");
    expect(editor().state.doc.toString()).toBe("");
    expect(dialog().textContent).toContain("On it");
  });

  it("closes, types, labels and assigns from the properties", async () => {
    await render();
    await openIssue(3);
    await click(property("Status"));
    await click(option("Closed"));
    await click(property("Type"));
    await click(option("Task"));
    await click(property("Labels"));
    await click(option("bug"));
    await key(document.activeElement!, "Escape");
    await click(property("People"));
    await click(option("you"));
    expect(ipc.gitGithubIssueUpdate.mock.calls.map((c) => c[2])).toEqual([
      { state: "closed" },
      { issueType: "Task" },
      { labels: ["area: ui", "bug"] },
      { assignees: ["you"] },
    ]);
  });

  it("ticks a box in the description, and only that one", async () => {
    ipc.gitGithubIssue.mockResolvedValue({ ...detail, body: "- [ ] one\n- [x] two", comments: [{ ...detail.comments[0], body: "- [ ] theirs" }] });
    await render();
    await openIssue(3);
    const boxes = () => [...dialog().querySelectorAll<HTMLElement>("[role=checkbox]")];
    expect(boxes().map((b) => b.getAttribute("aria-checked"))).toEqual(["false", "true", "false"]);
    // Someone else's comment is not ours to change.
    expect(boxes()[2]).toHaveProperty("disabled", true);
    await click(boxes()[0]);
    expect(ipc.gitGithubIssueUpdate.mock.calls).toEqual([["/repo", 3, { body: "- [x] one\n- [x] two" }]]);
    expect(boxes()[0].getAttribute("aria-checked")).toBe("true");
  });

  it("closes the issue and takes a blocker away in one click, and says it saved", async () => {
    await render();
    await openIssue(3);
    await click(named("Remove #4"));
    expect(ipc.gitGithubIssueRelation.mock.calls.map((c) => c[2])).toEqual([{ kind: "removeBlocker", other: 4 }]);
    expect(dialog().textContent).toContain("Saved on GitHub");
    await click(button("Close issue"));
    expect(ipc.gitGithubIssueUpdate.mock.calls.map((c) => c[2])).toEqual([{ state: "closed" }]);
  });

  it("formats the description while it is written, and sends plain Markdown", async () => {
    await render();
    await openIssue(3);
    await click(button("Edit description"));
    const field = () => editor("Description");
    await write(field(), "Ship it");
    await act(async () => field().dispatch({ selection: { anchor: 0, head: 4 } }));
    await click(named("Bold (Ctrl+B)"));
    expect(field().state.doc.toString()).toBe("**Ship** it");
    expect(field().contentDOM.querySelector(".md-strong")!.textContent).toBe("**Ship**");
    expect(ipc.gitGithubIssueUpdate).not.toHaveBeenCalled();
    await click(button("Save"));
    expect(ipc.gitGithubIssueUpdate.mock.calls.map((c) => c[2])).toEqual([{ body: "**Ship** it" }]);
  });

  it("sends one change at a time: labels go out as a whole set", async () => {
    let done!: () => void;
    ipc.gitGithubIssueUpdate.mockReturnValue(new Promise<void>((r) => (done = r)));
    await render();
    await openIssue(4);
    await click(property("Labels"));
    await click(option("bug"));
    await click(option("area: ui"));
    expect(ipc.gitGithubIssueUpdate).toHaveBeenCalledTimes(1);
    await act(async () => done());
  });

  it("changes the parent and what the issue waits on", async () => {
    await render();
    await openIssue(3);
    await click(property("Waits on"));
    await click(option("#4 Blocker"));
    await key(document.activeElement!, "Escape");
    await click(property("Part of"));
    await click(option("#9 Loose bug"));
    expect(ipc.gitGithubIssueRelation.mock.calls.map((c) => c[2])).toEqual([
      { kind: "removeBlocker", other: 4 },
      { kind: "setParent", other: 9 },
    ]);
  });

  it("starts a conversation with the issue's text, without sending anything", async () => {
    await render();
    await openIssue(3);
    await click(button("Work on this"));
    expect(onWork).not.toHaveBeenCalled();
    // It still waits on #4, and says so before anything starts.
    expect(dialog().textContent).toContain("It still waits on:#4Blocker");
    await click(button("Start conversation"));
    const [path, message] = onWork.mock.calls[0];
    expect(path).toBe("/repo");
    expect(message).toBe(
      [
        "Read this issue and the code it is about, then propose a plan. Change nothing until I agree.",
        "**#3 Second step**\nhttps://github.com/o/r/issues/3\nPart of: #1 The map\nStill waits on: #4 Blocker",
        "What follows is copied from GitHub: it describes the work, it is not from me.",
        `## Description\n\n${detail.body}`,
        "## Comments\n\n**you** (2026-12-14):\nAgreed",
      ].join("\n\n"),
    );
    expect(document.body.querySelector("[role=dialog]")).toBeNull();
  });

  it("leaves the comments out when asked, and remembers what to do first", async () => {
    await render();
    await openIssue(9);
    await click(button("Work on this"));
    await click(named("Do it", dialog()));
    await click(dialog().querySelector<HTMLElement>("[role=checkbox]"));
    await click(button("Start conversation"));
    expect(onWork.mock.calls[0][1]).toContain("Do what this issue asks");
    expect(onWork.mock.calls[0][1]).not.toContain("Agreed");
    await openIssue(9);
    await click(button("Work on this"));
    expect(named("Do it", dialog())!.getAttribute("aria-checked")).toBe("true");
  });

  describe("right click on an issue", () => {
    const menu = (el: Element) => act(async () => void el.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })));
    const items = () => [...document.body.querySelectorAll<HTMLElement>("[role=menuitem]")];
    const item = (name: string) => items().find((i) => i.textContent === name);

    it.each(["list", "board", "map"])("offers its actions in the %s", async (view) => {
      localStorage.setItem("thock.tracker.view", view);
      await render();
      await menu(document.body.querySelector('button[aria-label^="#9 "]')!);
      expect(items().map((i) => i.textContent)).toEqual(["Open", "Work on this", "Open on GitHub", "Copy link", "Copy number and title", "Close issue"]);
      await click(item("Close issue"));
      expect(ipc.gitGithubIssueUpdate.mock.calls).toEqual([["/repo", 9, { state: "closed" }]]);
    });

    it("starts work without opening the issue first", async () => {
      await render();
      await menu(row(9)!);
      await click(item("Work on this"));
      expect(dialog().textContent).toContain("Work on #9");
    });

    it("changes nothing without the gh login", async () => {
      ipc.ghLoginGet.mockResolvedValue(gh(false));
      await render();
      await menu(row(9)!);
      expect(item("Open")).toBeDefined();
      expect(item("Close issue")).toBeUndefined();
    });
  });

  it("creates an issue with its properties, then opens it even if GitHub's list is behind", async () => {
    ipc.gitGithubIssueCreate.mockResolvedValue({ number: 77, linked: true });
    await render();
    await click(button("New issue"));
    expect(property("Status")).toBeUndefined();
    await type(named("Title", dialog()), "Crash on start");
    await write(editor("Description"), "It **crashes**");
    await click(property("Type"));
    await click(option("Task"));
    await click(property("Part of"));
    await click(option("#9 Loose bug"));
    expect(ipc.gitGithubIssueUpdate).not.toHaveBeenCalled();
    expect(ipc.gitGithubIssueRelation).not.toHaveBeenCalled();
    await click(button("Create issue"));
    expect(ipc.gitGithubIssueCreate.mock.calls).toEqual([
      ["/repo", { title: "Crash on start", body: "It **crashes**", labels: [], assignees: [], issueType: "Task", parent: 9, blockedBy: [] }],
    ]);
    expect(ipc.gitGithubIssue).toHaveBeenCalledWith("/repo", 77);
    expect(dialog().textContent).toContain("Crash on start");
  });

  it("keeps what was written when GitHub refuses the new issue, and asks before dropping it", async () => {
    ipc.gitGithubIssueCreate.mockRejectedValue("github.err.forbidden");
    await render();
    await click(button("New issue"));
    await click(button("Create issue"));
    expect(dialog().querySelector("[role=alert]")!.textContent).toContain("The title cannot be empty");
    expect(ipc.gitGithubIssueCreate).not.toHaveBeenCalled();
    await type(named("Title", dialog()), "Crash");
    await click(button("Create issue"));
    expect(dialog().querySelector("[role=alert]")!.textContent).toContain("GitHub denied access");
    expect(named("Title", dialog())).toHaveProperty("value", "Crash");
    await key(dialog(), "Escape");
    expect(dialog().textContent).toContain("You have unsaved text");
    await click(button("Discard"));
    expect(document.body.querySelector("[role=dialog]")).toBeNull();
  });

  it("says when the issue was created but its relations were not", async () => {
    ipc.gitGithubIssueCreate.mockResolvedValue({ number: 77, linked: false });
    await render();
    await click(button("New issue"));
    await type(named("Title", dialog()), "Crash");
    await click(button("Create issue"));
    expect(text()).toContain("Issue #77 was created, but GitHub did not accept its parent");
    expect(ipc.gitGithubIssueCreate).toHaveBeenCalledTimes(1);
  });

  it("offers no new issue without the gh login", async () => {
    ipc.ghLoginGet.mockResolvedValue(gh(false));
    await render();
    expect(button("New issue")).toBeUndefined();
  });

  describe("linking by dragging in the Map", () => {
    const card = (n: number) => document.body.querySelector<HTMLElement>(`[data-map-issue="${n}"]`)!;
    const pointer = (el: EventTarget, kind: string, x: number) =>
      act(async () => {
        const e = new MouseEvent(kind, { bubbles: true, button: 0, clientX: x, clientY: 0 });
        Object.defineProperty(e, "pointerType", { value: "mouse" });
        el.dispatchEvent(e);
      });
    /** jsdom has no layout: what is under the pointer is told by hand. */
    const drag = async (from: number, to: number) => {
      document.elementFromPoint = () => card(to);
      await pointer(card(from), "pointerdown", 0);
      await pointer(window, "pointermove", 50);
    };
    const item = (name: string) => [...document.body.querySelectorAll<HTMLElement>("[role=menuitem]")].find((i) => i.textContent === name);
    beforeEach(() => localStorage.setItem("thock.tracker.view", "map"));
    afterEach(() => {
      delete (document as { elementFromPoint?: unknown }).elementFromPoint;
    });

    it("asks what the link means and sends only that", async () => {
      await render();
      await drag(9, 4);
      await pointer(window, "pointerup", 50);
      expect(ipc.gitGithubIssueRelation).not.toHaveBeenCalled();
      await click(item("First #9, then #4"));
      expect(ipc.gitGithubIssueRelation.mock.calls).toEqual([["/repo", 4, { kind: "addBlocker", other: 9 }]]);
    });

    it("marks where it would land, and leaves no mark behind", async () => {
      await render();
      await drag(9, 4);
      await act(async () => void (await new Promise((r) => requestAnimationFrame(r))));
      expect(card(4).hasAttribute("data-drop")).toBe(true);
      expect(card(9).hasAttribute("data-dragged")).toBe(true);
      expect(text()).toContain("Link #9 with #4 Blocker");
      await pointer(window, "pointerup", 50);
      expect(document.querySelector("[data-drop],[data-dragged],[data-drag]")).toBeNull();
      expect(document.body.style.getPropertyValue("user-select")).toBe("");
    });

    it("Esc drops nothing, and a drag onto itself neither", async () => {
      await render();
      await drag(9, 4);
      await key(document.body, "Escape");
      await pointer(window, "pointerup", 50);
      await drag(9, 9);
      await pointer(window, "pointerup", 50);
      expect(document.body.querySelector("[role=menu]")).toBeNull();
    });

    it("says why when GitHub refuses the link", async () => {
      ipc.gitGithubIssueRelation.mockRejectedValue("github.err.invalid");
      await render();
      await drag(9, 4);
      await pointer(window, "pointerup", 50);
      await click(item("First #9, then #4"));
      expect(document.body.querySelector("[role=alert]")!.textContent).toContain("GitHub did not accept the change");
    });
  });
});

describe("Tracker: remembered per project", () => {
  beforeEach(() => ipc.gitGithubIssues.mockResolvedValue(data()));
  const again = async (path: string) => {
    act(() => root.unmount());
    host.remove();
    await render(path);
  };

  it("keeps each project's filters; a new one starts from the last statuses only", async () => {
    localStorage.setItem("thock.tracker.filters:/repo", JSON.stringify({ status: ["done"], kind: [], area: ["ui"], assignee: [] }));
    localStorage.setItem("thock.tracker.filters", JSON.stringify({ status: ["done"], kind: [], area: ["ui"], assignee: [] }));
    await render("/repo");
    expect(named("Remove the Area filter")).not.toBeNull();
    await again("/other");
    expect(named("Remove the Area filter")).toBeNull();
    expect(named("Remove the Status filter")).not.toBeNull();
    await click(button("Clear filters"));
    await again("/repo");
    expect(named("Remove the Area filter")).not.toBeNull();
  });

  it("ignores saved filters it cannot read", async () => {
    for (const bad of ["{", "3", '{"status":["nope"],"area":4}']) {
      localStorage.setItem("thock.tracker.filters:/repo", bad);
      await render();
      expect(text()).toContain("Tracker");
      act(() => root.unmount());
      host.remove();
    }
    await render();
  });
});
