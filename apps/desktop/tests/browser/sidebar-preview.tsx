// Open /tests/browser/sidebar-preview.html with the Vite dev server running.
// Visual preview of the shell's left zone: the real ProjectSidebar with
// sample projects, inside the same floating frame AppShell uses. No backend.
// With ?live a chat goes from idle to working, asking, unread and back.
import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import "../../src/index.css";
import "@thock/i18n";
import { ProjectSidebar } from "../../src/shell/sidebar/ProjectSidebar";
import { RAIL_WIDTH, ShellRail } from "../../src/shell/sidebar/ShellRail";
import type { AiChatRepoSection } from "@thock/chat/components/application/ai-chat/sidebar-types";

localStorage.setItem("thock.language", new URLSearchParams(location.search).get("lang") ?? "it");
if (new URLSearchParams(location.search).has("dark")) document.documentElement.classList.add("dark");

const H = 3_600_000;
const t = (id: string, label: string, hours: number, extra: object = {}) => ({ id, label, time: "", updatedAt: Date.now() - hours * H, engine: "claude", ...extra });
const sections: AiChatRepoSection[] = [
  {
    id: null,
    name: "",
    repos: [
      {
        id: "w1", label: "thock", path: "/p/thock",
        threads: [
          t("a", "Sidebar floating e header nel foglio", 0.1, { streaming: true }),
          t("b", "Tracker per repository privati", 1),
          t("c", "Avatar GitHub senza accesso di default", 3),
          t("d", "Come vengono creati i workspace", 26, { engine: "codex" }),
          t("e", "Test Rust ancora più veloci", 50),
          t("k", "Regole del progetto", 200, { pinned: true }),
        ],
      },
      { id: "w2", label: "piu_store_locator", path: "/p/psl", threads: [t("f", "Flyer word export", 2, { unseen: true, folder: "psl/export" }), t("g", "Mappa dei negozi", 72)] },
      { id: "w3", label: "dotfiles", path: "/p/dot", threads: [t("i", "Alias della shell", 90)] },
    ],
  },
] as AiChatRepoSection[];

const STEPS = [{}, { streaming: true }, { streaming: true }, { unseen: true }];
/** The sample projects with "Alias della shell" at that step of its life. */
const at = (step: number): AiChatRepoSection[] =>
  sections.map((section) => ({
    ...section,
    repos: section.repos.map((repo) => ({ ...repo, threads: repo.threads.map((thread) => (thread.id === "i" ? { ...thread, ...STEPS[step] } : thread)) })),
  }));

const rail = new URLSearchParams(location.search).has("rail");

function Preview() {
  const noop = () => {};
  const [step, setStep] = useState(0);
  useEffect(() => {
    if (!new URLSearchParams(location.search).has("live")) return;
    const clock = setInterval(() => setStep((now) => (now + 1) % STEPS.length), 1500);
    return () => clearInterval(clock);
  }, []);
  return (
    <div className="k-root flex h-dvh w-full bg-frame">
      {rail ? (
        <div style={{ width: RAIL_WIDTH + 16 }} className="h-full p-2">
          <div className="h-full overflow-hidden rounded-[var(--k-radius-sheet)] border border-line-card bg-sheet shadow-[var(--k-shadow-composer)]">
            <ShellRail sections={sections} waitingIds={new Set(["b"])} activeThreadId={null} onOpenProject={noop} onNewConversation={noop} onOpenSettings={noop} />
          </div>
        </div>
      ) : (
      <div style={{ width: 280 }} className="h-full p-2">
        <div className="h-full overflow-hidden rounded-[var(--k-radius-sheet)] border border-line-card bg-sheet shadow-[var(--k-shadow-composer)]">
          <ProjectSidebar
            sections={at(step)}
            activeThreadId="c"
            waitingIds={new Set(step === 2 ? ["b", "i"] : ["b"])}
            onThreadSelect={noop}
            onThreadAction={noop}
            onCopyThreadId={noop}
            onNewConversation={noop}
            onNewInProject={noop}
            onAddProject={noop}

            onOpenSettingsPage={noop}
            onOpenSettings={noop}
            onSetProjectAlias={noop}
            onSetProjectArchived={noop}
            onSetProjectPinned={noop}
            onNewWorktree={noop}
            onDeleteWorktree={noop}
          />
        </div>
      </div>
      )}
      <div className="m-2 ml-0 flex flex-1 flex-col overflow-hidden rounded-[var(--k-radius-sheet)] border border-line-card bg-sheet shadow-[var(--k-shadow-composer)]">
        <header className="flex h-12 items-center border-b border-line-subtle px-4 text-headline text-fg-1">Avatar GitHub senza accesso di default</header>
      </div>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<Preview />);
