// Open /tests/browser/sidebar-preview.html with the Vite dev server running.
// Visual preview of the shell's left zone: the real ProjectSidebar with
// sample projects, inside the same floating frame AppShell uses. No backend.
import { createRoot } from "react-dom/client";
import "../../src/index.css";
import "@thock/i18n";
import { ProjectSidebar } from "../../src/shell/sidebar/ProjectSidebar";
import { RAIL_WIDTH, ShellRail } from "../../src/shell/sidebar/ShellRail";
import type { AiChatRepoSection } from "@thock/chat/components/application/ai-chat/sidebar-types";

localStorage.setItem("thock.language", new URLSearchParams(location.search).get("lang") ?? "it");
if (new URLSearchParams(location.search).has("dark")) document.documentElement.classList.add("dark");

const t = (id: string, label: string, time: string, extra: object = {}) => ({ id, label, time, engine: "claude", ...extra });
const sections: AiChatRepoSection[] = [
  {
    id: null,
    name: "",
    repos: [
      {
        id: "w1", label: "thock", path: "/p/thock", defaultOpen: true,
        threads: [
          t("a", "Sidebar floating e header nel foglio", "2m", { streaming: true }),
          t("b", "Tracker per repository privati", "1h", { unseen: true }),
          t("c", "Avatar GitHub senza accesso di default", "3h"),
          t("d", "Come vengono creati i workspace", "ieri", { engine: "codex" }),
          t("e", "Test Rust ancora più veloci", "2g"),
        ],
      },
      { id: "w2", label: "piu_store_locator", path: "/p/psl", threads: [t("f", "Flyer word export", "3g")] },
      { id: "w3", label: "dotfiles", path: "/p/dot", threads: [] },
    ],
  },
];

const rail = new URLSearchParams(location.search).has("rail");

function Preview() {
  const noop = () => {};
  return (
    <div className="k-root flex h-dvh w-full bg-frame">
      {rail ? (
        <div style={{ width: RAIL_WIDTH + 16 }} className="h-full p-2">
          <div className="h-full overflow-hidden rounded-[var(--k-radius-sheet)] border border-line-card bg-sheet shadow-[var(--k-shadow-composer)]">
            <ShellRail sections={sections} waitingIds={new Set(["b", "f"])} homeActive={false} onExpand={noop} onHome={noop} onNewConversation={noop} onOpenPalette={noop} onOpenSettings={noop} />
          </div>
        </div>
      ) : (
      <div style={{ width: 280 }} className="h-full p-2">
        <div className="h-full overflow-hidden rounded-[var(--k-radius-sheet)] border border-line-card bg-sheet shadow-[var(--k-shadow-composer)]">
          <ProjectSidebar
            sections={sections}
            activeThreadId="c"
            waitingIds={new Set(["b", "f"])}
            onThreadSelect={noop}
            onThreadAction={noop}
            onCopyThreadId={noop}
            onNewConversation={noop}
            onNewInProject={noop}
            onAddProject={noop}
            onOpenPalette={noop}
            view="conversation"
            onOpenView={noop}
            onOpenSettingsPage={noop}
            onOpenSettings={noop}
            onCollapse={noop}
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
