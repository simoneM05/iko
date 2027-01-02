import type { GitFileEntry } from "@thock/ipc";

export function sumLines(files: readonly GitFileEntry[]): { additions: number; deletions: number } {
  let [additions, deletions] = [0, 0];
  for (const file of files) {
    additions += file.additions ?? 0;
    deletions += file.deletions ?? 0;
  }
  return { additions, deletions };
}
