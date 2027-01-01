// Repro fixture: the REAL ConversationFooter (same composer the session
// page uses) with an active session seeded into the real chat store, plus
// seeded agent/prompt catalogs. Type `#` / `!` in the field to exercise the
// pickers exactly as the app does. Probe: after typing, document body text
// must contain My Agents / New agent (agent menu) or New prompt.
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { HashRouter } from "react-router-dom";
import "../../src/index.css";
import "@thock/i18n";
import { ConversationFooter } from "@thock/chat/features/chat/components/ConversationFooter";
import { useChatStore } from "@thock/chat/features/chat/store";
import { useBotStore } from "@thock/agents/features/bots/bot-store";
import type { BotConfig } from "@thock/ipc";
import { usePromptStore } from "@thock/agents/features/prompts/prompt-store";

const ROOT = "/fixture-ws";

const makeBot = (
  overrides: Partial<BotConfig> & Pick<BotConfig, "id" | "name">,
): BotConfig => ({
  slug: overrides.id,
  title: null,
  description: null,
  avatar: { type: "emoji", value: "🔍" },
  soul: "",
  instructions: "",
  capabilities: { skills: [], tools: [], mcpServers: [] },
  runtime: { kind: "direct", model: null, cwd: null, extraArgs: [], permissionMode: "ask" },
  memory: {
    enabled: true,
    writeApproval: false,
    memoryCharLimit: 2200,
    reviewEnabled: true,
    reviewEveryNTurns: 5,
  },
  source: "custom",
  builtinId: null,
  pinned: false,
  hidden: false,
  schemaVersion: 1,
  createdAt: 0,
  updatedAt: 0,
  ...overrides,
});

useBotStore.setState({
  bots: [
    makeBot({
      id: "a1",
      name: "Code reviewer",
      title: "Strict gatekeeper",
      description: "Flags only problems that affect runtime.",
    }),
  ],
  builtInAgents: [],
  builtInDivisions: [],
  loaded: true,
  refresh: async () => {},
});
usePromptStore.setState({
  byRoot: {
    [ROOT]: {
      entries: [
        { name: "review", path: "/fixture-ws/.kitsubi/prompts/review.md", description: "Line-by-line review", content: "Please review…", scope: "workspace" },
      ],
      status: "ready",
      fetchedAt: Date.now(),
    },
  },
  ensure: () => {},
  refresh: async () => {},
});

const ACTIVE = { engine: "claude", sessionId: "s-1", workspacePath: ROOT };

function Fixture() {
  const [draft, setDraft] = useState("");
  return (
    <div className="flex min-h-dvh flex-col justify-end bg-background-primary-default">
      <ConversationFooter
        active={ACTIVE}
        queue={[]}
        onRemoveQueued={() => {}}
        onMoveQueued={() => {}}
        onSendQueuedNow={() => {}}
        imageError={null}
        branchError={null}
        onDismissImageError={() => {}}
        onDismissBranchError={() => {}}
        texts={[]}
        onPasteText={() => false}
        onChangeText={() => {}}
        previews={{}}
        references={[]}
        onRemoveAttachment={() => {}}
        draft={draft}
        onDraftChange={setDraft}
        onSubmit={() => {}}
        sendShortcut="enter"
        onStop={() => {}}
        streaming={false}
        noEnabledEngines={false}
        composerInputRef={{ current: null }}
        addMenu={null}
        cliMenu={null}
        permissionMenu={null}
        supportsImages={false}
        onPasteImages={() => {}}
        sessionUsage={null}
        contextMax={0}
        branch={undefined}
        branches={undefined}
        onBranchSelect={() => {}}
        onBranchCreate={() => {}}
      />
    </div>
  );
}

createRoot(document.getElementById("fixture")!).render(
  <HashRouter>
    <Fixture />
  </HashRouter>,
);
