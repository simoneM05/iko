// Open /tests/browser/plan-review.html with the Vite dev server running.
// Static visual acceptance for the plan preview & approval UI: timeline
// cards in every lifecycle state, the approval dock over the composer, and
// a long Markdown plan (CJK / emoji / table / code / very long text) both inline
// and in the full-preview overlay. No model, no IPC, no saved conversation.
import { useState } from "react";
import type { ReactNode } from "react";
import { createRoot } from "react-dom/client";
import "../../src/index.css";
import "@thock/i18n";
import type { PlanReview } from "@thock/ipc";
import { useChatStore } from "@thock/chat/features/chat/store";
import { EMPTY_SESSION } from "@thock/chat/features/chat/store/stream";
import { sessionKey } from "@thock/chat/features/chat/store/persistence";
import { PlanReviewCard } from "@thock/chat/features/chat/components/PlanReviewCard";
import {
  PlanReviewDock,
  usePendingPlanReview,
} from "@thock/chat/features/chat/components/PlanReviewDock";
import { PlanPreviewOverlay } from "@thock/chat/features/chat/components/PlanReviewCard";
import Markdown from "@thock/chat/features/chat/components/Markdown";

const LONG_PLAN = `# Desktop plan approval rework 🚀

> Goal: one plan preview and manual approval for all five engines; an approval only applies to the complete version the user saw.

## Background

当前 OMP 会自动批准计划,需要改为原生等待 + 用户显式决策。涉及事件、持久化、UI 三层。

## Phased rollout ✅

| Phase | Scope | Exit criteria |
| --- | --- | --- |
| P1 | Approval core (plan_review table + CAS) | Concurrency arbitration tests pass |
| P2 | Unified UI (card + dock) | Full simulated lifecycle is operable |
| P3 | OMP ACP integration | End to end on a real machine |
| P4 | Codex / DSH | Both lifecycles pass |

## Key code

\`\`\`rust
pub(crate) fn submit_decision(
    db: &Db,
    plan_id: &str,
    expected_revision: i64,
    decision: PlanDecision,
    feedback: Option<&str>,
) -> Result<PlanReview, SubmitError> {
    // Atomic claim: a repeated click returns the same result or an explicit conflict
    db.cas_submit(plan_id, expected_revision, decision, feedback)
}
\`\`\`

## Risks and safeguards

1. **No implementation while waiting** — a file sentinel proves the project is untouched before approval.
2. **Double click / multiple windows** — expectedRevision CAS, only one submitter wins.
3. **Wrong approval on resume** — active requests are checked against the native state; stale ones become expired.

See the [PRD](../.omx/plans/prd-plan-approval-2026-09-22.md).
`;

// Very long text: repeated sections make the preview panel actually scroll.
const VERY_LONG_PLAN = Array.from(
  { length: 12 },
  (_, i) =>
    `\n## Phase ${i + 1}: rework module ${String.fromCharCode(65 + i)}\n\n- Subtask ${i + 1}.1: map the current state and callers\n- Subtask ${i + 1}.2: implement and add tests\n- Subtask ${i + 1}.3: regression check 🔍\n\n\`\`\`sh\ncargo test --lib module_${String.fromCharCode(97 + i)}\n\`\`\`\n`,
).join("");

const FULL_CONTENT = LONG_PLAN + VERY_LONG_PLAN;

function recordOf(over: Partial<PlanReview>): PlanReview {
  return {
    planId: "fixture-plan",
    engine: "omp",
    sessionId: "fixture-session",
    workspacePath: "/tmp/fixture",
    runId: "fixture-run",
    revision: 1,
    title: "Desktop plan approval rework",
    content: FULL_CONTENT,
    contentHash: "fixture",
    complete: true,
    reviewKind: "native_request",
    nativePlanId: null,
    execPermission: "manual",
    status: "awaiting_review",
    execution: "not_started",
    decisionIntentAt: null,
    appliedAt: null,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    supersededBy: null,
    ...over,
    revision: over.revision ?? 1,
  };
}

const AWAITING = recordOf({ revision: 2, status: "awaiting_review" });
const CARDS: PlanReview[] = [
  recordOf({
    revision: 0,
    status: "draft",
    complete: false,
    title: "",
    content: "# Desktop plan approval rework 🚀\n\n> Goal: one plan preview for all five engines… (planning, body still updating)",
  }),
  AWAITING,
  recordOf({ revision: 1, status: "superseded", supersededBy: 2 }),
  recordOf({ revision: 3, status: "approved", execution: "running" }),
  recordOf({ revision: 4, status: "expired", title: "Expired old plan" }),
];

const KEY = sessionKey("claude", "fixture-session", "/tmp/fixture");

// Seed the store so the dock resolves its pending plan exactly like the app.
useChatStore.setState({
  openTabs: [{ engine: "claude", sessionId: "fixture-session", workspacePath: "/tmp/fixture" }],
  active: { engine: "claude", sessionId: "fixture-session", workspacePath: "/tmp/fixture" },
  bySession: {
    [KEY]: {
      ...EMPTY_SESSION,
      streaming: true,
      messages: [
        { seq: 1, role: "user", text: "Help me rework plan approval", ts: null },
        { seq: 2, role: "plan_review", text: AWAITING.title, ts: null, planReview: AWAITING },
      ],
    },
  },
  streamingByKey: { [KEY]: true },
});

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-body-2-medium text-text-secondary">{title}</h2>
      {children}
    </section>
  );
}

function DockProbe() {
  // Readout proving the dock resolves the same pending record as the app.
  const pending = usePendingPlanReview();
  return (
    <div data-testid="pending-readout" className="text-caption-1-regular text-text-tertiary">
      pending: {pending?.planReview ? `${pending.planReview.planId} v${pending.planReview.revision} (${pending.planReview.status})` : "null"}
    </div>
  );
}

function Fixture() {
  const [overlayOpen, setOverlayOpen] = useState(false);
  return (
    <div className="min-h-dvh bg-background-primary-default px-4 py-8">
      <div className="mx-auto flex max-w-[750px] flex-col gap-8">
        <Section title="Timeline cards (draft / awaiting / superseded / approved / expired)">
          {CARDS.map((record) => (
            <PlanReviewCard
              key={`${record.planId}-${record.revision}-${record.status}`}
              message={{ seq: record.revision + 10, role: "plan_review", text: record.title, ts: null, planReview: record }}
              workspacePath="/tmp/fixture"
            />
          ))}
        </Section>
        <Section title="Approval dock (covers the composer)">
          <PlanReviewDock />
          <DockProbe />
        </Section>
        <Section title="Long Markdown preview (CJK / emoji / table / code block / very long text)">
          <div className="max-h-[480px] overflow-y-auto rounded-xl border border-border-secondary px-4 py-3">
            <Markdown text={FULL_CONTENT} workspacePath="/tmp/fixture" />
          </div>
          <div>
            <button
              type="button"
              onClick={() => setOverlayOpen(true)}
              className="cursor-pointer rounded-md border border-border-secondary bg-background-secondary-default px-2.5 py-1 text-caption-1-medium text-text-secondary hover:bg-background-tertiary-hover"
            >
              Open full preview (side panel)
            </button>
          </div>
        </Section>
      </div>
      {overlayOpen && (
        <PlanPreviewOverlay
          record={AWAITING}
          workspacePath="/tmp/fixture"
          onClose={() => setOverlayOpen(false)}
        />
      )}
    </div>
  );
}

createRoot(document.getElementById("fixture")!).render(<Fixture />);
