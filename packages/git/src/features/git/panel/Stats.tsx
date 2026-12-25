import { kx } from "@thock/ui/kit/primitives";
import { statusLetter } from "../git-tree-colors";

/** Added and removed lines; a zero is not written. */
export function Stats({ additions = 0, deletions = 0, className }: { additions?: number; deletions?: number; className?: string }) {
  return (
    <span className={kx("k-tnum flex shrink-0 items-center gap-1.5 text-[12.5px]", className)}>
      {additions > 0 && <span className="text-diff-add-mark">+{additions}</span>}
      {deletions > 0 && <span className="text-diff-del-mark">−{deletions}</span>}
    </span>
  );
}

const LETTER: Record<string, string> = {
  A: "text-diff-add-mark",
  U: "text-diff-add-mark",
  D: "text-diff-del-mark",
  R: "text-[#2f6fd0] dark:text-[#7fb8ff]",
  C: "text-[#2f6fd0] dark:text-[#7fb8ff]",
};

export function StatusLetter({ status, untracked = false, className }: { status: string; untracked?: boolean; className?: string }) {
  const letter = statusLetter(status, untracked);
  return (
    <span className={kx("w-4 shrink-0 text-center font-code text-[12px] font-semibold", LETTER[letter] ?? "text-(--k-low-text)", className)}>
      {letter}
    </span>
  );
}
