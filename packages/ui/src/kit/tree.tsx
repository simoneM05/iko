import ChevronRight from "../icons/chevron-right";
import { kx } from "./primitives";

/** Every tree of the app (files, changes, projects) is drawn with these: one
 *  mark column, a chevron for what opens, and a thin line for each level. */
const STEP = 16;
const MARK = 16;

/** The levels above a row: a line under the mark of each folder it is in. */
export function TreeLines({ depth }: { depth: number }) {
  return (
    <span aria-hidden className="flex shrink-0 self-stretch" style={{ width: depth * STEP }}>
      {Array.from({ length: depth }, (_, level) => (
        <span key={level} className="h-full shrink-0" style={{ width: STEP, paddingLeft: MARK / 2 - 0.5 }}>
          <span className="block h-full w-px bg-line-subtle" />
        </span>
      ))}
    </span>
  );
}

export function TreeChevron({ open }: { open: boolean }) {
  return (
    <span aria-hidden className="grid size-4 shrink-0 place-items-center text-panel-dim">
      <ChevronRight className={kx("size-3.5 transition-transform duration-(--k-dur-base) ease-(--k-ease) motion-reduce:transition-none", open && "rotate-90")} />
    </span>
  );
}
