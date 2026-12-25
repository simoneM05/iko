import { memo } from "react";
import { kx } from "@thock/ui/kit/primitives";
import type { GraphLine } from "../commit-graph";
import { laneX, trunkTone, type Rail, type Tone } from "./rail";
import { ROW_HEIGHT } from "./rows";

const HEIGHT = ROW_HEIGHT.commit;
/** The dots sit on the middle of the title. */
const DOT_Y = 17;
const RING = 7;
const STROKE: Record<Exclude<Tone, "none">, string> = {
  trunk: "stroke-[#f47a38] dark:stroke-[#ff8a4c]",
  draft: "stroke-[#f47a38] dark:stroke-[#ff8a4c]",
  other: "stroke-[#b4b8c0] dark:stroke-[#5a5e68]",
};

function Line({ line, top, bottom, tone }: { line: GraphLine; top: number; bottom: number; tone: Tone }) {
  if (tone === "none") return null;
  const [a, b, half] = [laneX(line.from), laneX(line.to), (top + bottom) / 2];
  return (
    <path
      d={a === b ? `M${a} ${top}V${bottom}` : `M${a} ${top}C${a} ${half} ${b} ${half} ${b} ${bottom}`}
      fill="none"
      strokeWidth={tone === "other" ? 1.5 : 2}
      strokeDasharray={tone === "draft" ? "3 4" : undefined}
      className={STROKE[tone]}
    />
  );
}

const isTrunk = (line: GraphLine) => line.from === 0 && line.to === 0;

/** A commit's dot, and the lines through its row. */
export const CommitRail = memo(function CommitRail({ rail, index }: { rail: Rail; index: number }) {
  const row = rail.rows[index];
  if (!row) return null;
  const isHead = index === rail.head;
  const own = rail.head >= 0 && row.lane === 0;
  // The ring of the last commit stays empty.
  const gap = isHead ? RING : 0;
  return (
    <svg aria-hidden width={laneX(2) + 8} height={HEIGHT} className="pointer-events-none absolute top-0 left-0">
      {row.above.map((line) => (
        <Line key={`a${line.from}`} line={line} top={0} bottom={DOT_Y - gap} tone={isTrunk(line) ? trunkTone(rail, index, "above") : "other"} />
      ))}
      {row.below.map((line) => (
        <Line key={`b${line.from}-${line.to}`} line={line} top={DOT_Y + gap} bottom={HEIGHT} tone={isTrunk(line) ? trunkTone(rail, index, "below") : "other"} />
      ))}
      <circle cx={laneX(row.lane)} cy={DOT_Y} r={4} className={own ? "fill-[#f47a38] dark:fill-[#ff8a4c]" : "fill-[#8d919c] dark:fill-[#7d818b]"} />
      {isHead && <circle data-head cx={laneX(row.lane)} cy={DOT_Y} r={RING} fill="none" strokeWidth={1.5} className={STROKE.trunk} />}
    </svg>
  );
});

/** The lines that go on beside a row that is not a commit: under commit
 *  `index`, or (without it) above them all. */
export function RailRest({ rail, index }: { rail: Rail; index?: number }) {
  const lanes = index === undefined ? [0] : (rail.rows[index]?.open ?? []);
  const line = (lane: number) => {
    const tone = lane !== 0 ? "other" : index === undefined ? "draft" : trunkTone(rail, index, "below");
    if (tone === "none") return null;
    return (
      <span
        key={lane}
        aria-hidden
        style={{ left: laneX(lane) - 1 }}
        className={kx(
          "pointer-events-none absolute inset-y-0 w-0",
          tone === "other" ? "border-l-[1.5px] border-[#b4b8c0] dark:border-[#5a5e68]" : "border-l-2 border-[#f47a38] dark:border-[#ff8a4c]",
          tone === "draft" && "border-dashed",
        )}
      />
    );
  };
  return <>{lanes.map(line)}</>;
}

/** The commit being written: an empty dot, open towards the last one. */
export function DraftDot() {
  return (
    <>
      <span aria-hidden style={{ left: laneX(0) - 5, top: 14 }} className="absolute size-2.5 rounded-full border-2 border-[#f47a38] dark:border-[#ff8a4c]" />
      <span aria-hidden style={{ left: laneX(0) - 1, top: 26 }} className="absolute bottom-0 w-0 border-l-2 border-dashed border-[#f47a38] dark:border-[#ff8a4c]" />
    </>
  );
}
