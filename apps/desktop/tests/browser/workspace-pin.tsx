// Open /tests/browser/workspace-pin.html under Vite. Uses the real sidebar,
// menu, store action and ordering with synthetic workspaces; native IPC is stubbed.
import { createRoot } from "react-dom/client";
import "../../src/index.css";
import "../../src/lib/i18n";
import { AiChatSidebar } from "../../src/components/application/ai-chat/ai-chat-sidebar";
import { useChatSidebar } from "../../src/features/chat/use-chat-sidebar";
import { useChatStore } from "../../src/features/chat/store";
import type { Workspace } from "../../src/lib/ipc";

const workspaces: Workspace[] = [
  { id: "alpha", path: "/demo/alpha", name: "Alpha project", lastOpenedAt: null, sortOrder: 0, groupId: null, pinned: false },
  { id: "beta", path: "/demo/beta", name: "Beta project", lastOpenedAt: null, sortOrder: 1, groupId: null, pinned: true },
  { id: "design", path: "/demo/design", name: "Design mockups", lastOpenedAt: null, sortOrder: 2, groupId: "team", pinned: false },
  { id: "client", path: "/demo/client", name: "Client workbench", lastOpenedAt: null, sortOrder: 3, groupId: "team", pinned: true },
];

useChatStore.setState({
  workspaces,
  sessions: [],
  openTabs: [],
  workspaceGroups: [{ id: "team", name: "Team projects", sortOrder: 0 }],
  archivedWorkspaces: [],
  workspaceAliases: {},
});

function Fixture() {
  const sidebar = useChatSidebar({
    sessionById: new Map(),
    threadStreaming: [],
    threadRetrying: [],
    collapseSidebarOnMobile: () => {},
    composerInputRef: { current: null },
    setDialog: () => {},
  });
  return (
    <div className="min-h-screen bg-background-secondary-default p-8 text-text-primary">
      <div className="mx-auto max-w-3xl">
        <h1 className="text-title-2-semibold">Workspace pinning preview</h1>
        <p className="mt-2 text-body-2-regular text-text-secondary">
          Right-click a workspace and choose “Pin workspace / Unpin workspace”; pinned items stay in their group. Drag the folder icon to reorder items of the same kind.
        </p>
        <p className="mt-1 text-body-2-regular text-text-secondary">
          Uses sample data and in-memory IPC; reloading the page restores the initial state and never touches real workspaces.
        </p>
        <div className="mt-6 flex h-[600px] overflow-hidden rounded-xl border border-border-button-default bg-background-primary-default shadow-lg">
          <AiChatSidebar
            repos={sidebar.repos}
            sections={sidebar.sections}
            onSetWorkspacePinned={sidebar.handleSetWorkspacePinned}
            onReorderWorkspaces={sidebar.handleReorderWorkspaces}
            onDropWorkspaceToSection={sidebar.handleDropWorkspaceToSection}
          />
          <div className="flex flex-1 items-center justify-center text-body-2-regular text-text-tertiary">
            This preview only shows the sidebar interactions
          </div>
        </div>
      </div>
    </div>
  );
}

createRoot(document.getElementById("fixture")!).render(<Fixture />);
