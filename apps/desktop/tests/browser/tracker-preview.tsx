import { createRoot } from "react-dom/client";
import "../../src/index.css";
import "@thock/i18n";
import { ipc, type GithubIssue, type Workspace } from "@thock/ipc/ipc";
import { TrackerPage } from "../../src/shell/views/TrackerPage";

/** The real TrackerPage with the IPC call replaced by fixed issues. */
const issue = (number: number, title: string, over: Partial<GithubIssue> = {}): GithubIssue => ({
  number, title, url: "", closed: false, labels: [], assignees: [], comments: 0, updatedAt: "", ...over,
});
ipc.gitGithubIssues = async () => ({
  repo: "owner/repo",
  issues: [
    issue(69, "Avatar GitHub dei progetti: niente accesso a GitHub di default", { labels: [{ name: "enhancement", color: "a2eeef" }, { name: "area: privacy e sicurezza", color: "d93f0b" }] }),
    issue(68, "Come vengono creati i workspace?", { comments: 2 }),
    issue(66, "Tracker per repository privati", { assignees: ["someone"], comments: 1 }),
    issue(55, "Finire i crate di dominio", { closed: true }),
    issue(47, "CI su GitHub: test automatici", { closed: true }),
  ],
});
ipc.githubAccount = async () => ({ login: null });
ipc.githubSignInStart = async () => ({ id: "x", userCode: "ABCD-1234", verificationUrl: "about:blank" });
ipc.githubSignInWait = () => new Promise(() => {});
ipc.githubSignInCancel = async () => {};
if (new URLSearchParams(location.search).has("private")) ipc.gitGithubIssues = () => Promise.reject("github.err.not_found");
if (new URLSearchParams(location.search).has("code")) setTimeout(() => [...document.querySelectorAll("button")].find((b) => b.textContent === "Connect GitHub")?.click(), 1500);
if (new URLSearchParams(location.search).has("dark")) document.documentElement.classList.add("dark");
createRoot(document.getElementById("root")!).render(
  <div className="flex h-screen flex-col bg-sheet">
    <TrackerPage workspaces={[{ id: "a", name: "thock", path: "/p" } as Workspace]} activePath="/p" />
  </div>,
);
