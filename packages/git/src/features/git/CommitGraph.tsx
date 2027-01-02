import { memo } from "react";
import type { GraphLine, GraphRow } from "./commit-graph";

const LANE = 12;
/** Lanes drawn; the ones past them share the last. */
const MAX_LANES = 6;
const COLORS = ["#3b82f6", "#22a861", "#d9942b", "#a56bf0", "#e0569b", "#18a5b8"];

export const laneColor = (lane: number) => COLORS[lane % COLORS.length];
const x = (lane: number) => Math.min(lane, MAX_LANES - 1) * LANE + LANE / 2;

/** Width of the drawing for these rows. */
export function graphWidth(rows: GraphRow[]): number {
  const last = rows.reduce((max, row) => Math.max(max, row.lane, ...row.open), 0);
  return Math.min(last + 1, MAX_LANES) * LANE;
}

function Line({ line, top, height }: { line: GraphLine; top: number; height: number }) {
  const [a, b, half] = [x(line.from), x(line.to), top + height / 2];
  const path = a === b ? `M${a} ${top}V${top + height}` : `M${a} ${top}C${a} ${half} ${b} ${half} ${b} ${top + height}`;
  return <path d={path} stroke={laneColor(line.lane)} strokeWidth={1.5} fill="none" />;
}

/** A commit's dot and the lines through its row. Hollow: not pushed yet. */
export const GraphCell = memo(function GraphCell({ row, width, height, hollow }: { row: GraphRow; width: number; height: number; hollow: boolean }) {
  return (
    <svg aria-hidden width={width} height={height} className="shrink-0">
      {row.above.map((line) => <Line key={`a${line.from}`} line={line} top={0} height={height / 2} />)}
      {row.below.map((line) => <Line key={`b${line.from}-${line.to}`} line={line} top={height / 2} height={height / 2} />)}
      <circle cx={x(row.lane)} cy={height / 2} r={3.5} stroke={laneColor(row.lane)} strokeWidth={2} className={hollow ? "fill-sheet" : undefined} fill={hollow ? undefined : laneColor(row.lane)} />
    </svg>
  );
});

/** The lines that go on beside an unfolded commit. */
export function GraphRest({ open, width }: { open: number[]; width: number }) {
  return (
    <div aria-hidden style={{ width }} className="relative shrink-0">
      {open.map((lane) => (
        <span key={lane} style={{ left: x(lane) - 0.75, width: 1.5, background: laneColor(lane) }} className="absolute inset-y-0" />
      ))}
    </div>
  );
}
