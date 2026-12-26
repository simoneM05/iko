"use client";

import type { ReactNode } from "react";
import { LogRow, ShimmerText } from "../agent-log/agent-log";

/**
 * Task List — step rows for the agent's working transcript.
 *
 * Only the step-row layer lives on: the animated top-level `TaskList` (timed
 * reveal, collapsing task headers) had no production caller and was removed.
 * `StepRow` is what MessageTimeline renders for each historical step; the
 * reveal, the clipping edge and the curved guide all come from Agent Log.
 */

/* ----------------------------------------------------------------- types */

export interface TaskListStep {
  /** The line of text, e.g. `Scanning 52 files`. */
  label: string;
  /** Drawn in place of the label. */
  body?: ReactNode;
}

export function StepRow({
  step,
  active,
  first,
  last,
  reduce,
  children,
}: {
  step: TaskListStep;
  active: boolean;
  first: boolean;
  last: boolean;
  reduce: boolean;
  children?: ReactNode;
}) {
  return (
    <LogRow first={first} last={last} reduce={reduce} plain={step.body !== undefined}>
      {step.body ?? (
        <span className="block py-1 break-words text-body-regular text-text-secondary">
          {active ? <ShimmerText>{step.label}</ShimmerText> : step.label}
        </span>
      )}
      {children}
    </LogRow>
  );
}
