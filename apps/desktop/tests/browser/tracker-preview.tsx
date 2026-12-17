import { createRoot } from "react-dom/client";
import "../../src/index.css";
import "@thock/i18n";
import { ipc, type GithubIssue, type Workspace } from "@thock/ipc/ipc";
import { TrackerPage } from "../../src/shell/views/tracker/TrackerPage";

/** The real TrackerPage with the IPC calls replaced by fixed issues: a map
 *  (#1) with sub-issues and dependencies, plus loose issues. Query flags:
 *  ?private (not found), ?nogh (no relations, gh not allowed), ?dark,
 *  ?view=map|list|board, ?open=<number> (issue dialog), ?partial (more open
 *  issues than were read; searching "vecchia" finds #812 on "GitHub"). */
const issue = (number: number, title: string, over: Partial<GithubIssue> = {}): GithubIssue => ({
  number, title, url: "", closed: false, labels: [], assignees: [], comments: 0, updatedAt: `2026-12-${String(15 - (number % 10)).padStart(2, "0")}T10:00:00Z`,
  parent: null, blockedBy: [], subTotal: 0, subDone: 0, issueType: null, createdAt: "2026-12-01T10:00:00Z", ...over,
});
const area = (name: string, color = "d4c5f9") => ({ name: `area: ${name}`, color });
const q = new URLSearchParams(location.search);
const relations = !q.has("nogh");
const issues = [
  issue(1, "Mappa: Thock, app per parlare con qualsiasi AI", { subTotal: 9, subDone: 3, labels: [{ name: "wayfinder:map", color: "0e8a16" }] }),
  issue(2, "Una conversazione usa una sola AI?", { parent: 1, closed: true }),
  issue(5, "Una conversazione può cambiare AI a metà?", { parent: 1, blockedBy: [2], labels: [area("motori e ai")] }),
  issue(6, "Dove vive la cronologia delle conversazioni?", { parent: 1, blockedBy: [5, 2], labels: [area("cronologia")], comments: 4 }),
  issue(7, "Cosa mostra il contatore dei costi?", { parent: 1, blockedBy: [12, 2], labels: [area("costi e limiti", "fbca04")], assignees: ["simoneM05"] }),
  issue(12, "Usare gli abbonamenti dentro i termini", { parent: 1, closed: true }),
  issue(16, "API Anthropic diretta: come entra in Thock?", { parent: 1, blockedBy: [6, 5], labels: [area("motori e ai")] }),
  issue(23, "Barra dei limiti sempre visibile", { parent: 1, blockedBy: [12, 7], labels: [area("costi e limiti", "fbca04")] }),
  issue(31, "Ricerca in tutte le conversazioni", { parent: 1, blockedBy: [6], labels: [area("cronologia")] }),
  issue(34, "Tutto da tastiera", { parent: 1, closed: true, labels: [area("interfaccia", "1d76db")] }),
  issue(66, "Tracker per repository privati", { labels: [{ name: "enhancement", color: "a2eeef" }, area("privacy e sicurezza", "d93f0b")], comments: 1 }),
  issue(70, "Kanban nel Tracker: leggere e spostare le card", { labels: [area("interfaccia", "1d76db")] }),
  issue(71, "«Nuova conversazione» sembra non fare nulla", { labels: [{ name: "bug", color: "d73a4a" }], assignees: ["simoneM05"] }),
  issue(55, "Finire i crate di dominio", { closed: true }),
].map((i) => (relations ? i : { ...i, parent: null, blockedBy: [], subTotal: 0, subDone: 0 }));

// `?partial`: a repository with more open issues than the Tracker read.
const partial = q.has("partial");
ipc.gitGithubIssues = async () => ({
  repo: "simoneM05/thock",
  issues,
  relations,
  openTotal: partial && relations ? 1234 : null,
  openPartial: partial,
  openMore: partial,
});
ipc.gitGithubIssueSearch = async (_path, text) => (text.includes("vecchia") ? [issue(812, "Una issue vecchia mai caricata")] : []);
ipc.gitGithubIssue = async (_path, number) => ({
  number,
  author: "simoneM05",
  createdAt: "2026-12-13T09:00:00Z",
  body: "## Contesto\n\nIl contatore deve mostrare **quanto costa** ogni turno e i limiti del piano.\n\n- Costo stimato per turno\n- Limite a 5 ore e a 7 giorni\n\n| Motore | Fonte |\n|---|---|\n| Claude Code | `rate_limit_event` |\n| Codex | `account/rateLimits/updated` |\n\nVedi [la documentazione](https://example.com).",
  comments: [{ author: "simoneM05", createdAt: "2026-12-14T09:00:00Z", body: "Deciso: barra sotto il campo di scrittura." }],
});
ipc.ghLoginGet = async () => ({ enabled: relations, available: true, command: "gh auth token --hostname github.com", host: "api.github.com" });
ipc.ghLoginSet = async () => {};
ipc.gitGithubIssueUpdate = async () => {};
ipc.gitGithubIssueComment = async () => {};
ipc.gitGithubIssueRelation = async () => {};
ipc.gitGithubChoices = async () => ({
  labels: [
    { name: "bug", color: "d73a4a" },
    { name: "enhancement", color: "a2eeef" },
    { name: "question", color: "d876e3" },
    { name: "wayfinder:map", color: "5319e7" },
    { name: "wayfinder:grilling", color: "5319e7" },
    { name: "wayfinder:prototype", color: "5319e7" },
    { name: "wayfinder:research", color: "5319e7" },
    ...["interfaccia", "cronologia", "motori e ai", "costi e limiti"].map((n) => area(n)),
  ],
  types: ["Task", "Bug", "Feature"],
  people: ["simoneM05", "octocat"],
});
ipc.gitWorkspaceAvatar = async () => null;
if (q.has("private")) ipc.gitGithubIssues = () => Promise.reject("github.err.not_found");
if (q.has("dark")) document.documentElement.classList.add("dark");
if (q.get("view")) localStorage.setItem("thock.tracker.view", q.get("view")!);
if (q.get("open")) {
  setTimeout(() => [...document.querySelectorAll<HTMLElement>("button[aria-label]")].find((b) => b.getAttribute("aria-label")?.startsWith(`#${q.get("open")} `))?.click(), 1200);
}
createRoot(document.getElementById("root")!).render(
  <div className="flex h-screen flex-col bg-sheet">
    <TrackerPage
      workspaces={[
        { id: "a", name: "thock", path: "/p", icon: "keyboard" } as Workspace,
        { id: "b", name: "volantino", path: "/w", icon: "briefcase" } as Workspace,
      ]}
      activePath="/p"
    />
  </div>,
);
