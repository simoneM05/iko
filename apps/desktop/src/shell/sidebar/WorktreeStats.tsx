import { useTranslation } from "react-i18next";
import { Stats } from "@thock/git/features/git/panel/Stats";
import type { ProjectPlace } from "@thock/workbench/project-places";

export interface WorktreeActions {
  /** Reads what changed in it; `again` also when it was read a moment ago. */
  onRead: (place: ProjectPlace, again: boolean) => void;
  onChanges: (place: ProjectPlace) => void;
}

/** What changed in the worktree of a chat, at the end of its second line: a
 *  press shows it over the conversation. It lies over the row, which is a button itself. */
export function WorktreeStats({ place, sums, onOpen }: { place: ProjectPlace; sums: { additions: number; deletions: number }; onOpen: (place: ProjectPlace) => void }) {
  const { t } = useTranslation();
  const label = `${t("worktree.changes")}: ${place.name}`;
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      onClick={() => onOpen(place)}
      // The arrows of the list are not for it.
      onKeyDown={(event) => event.stopPropagation()}
      className="absolute top-[26px] right-1 flex h-[22px] cursor-pointer items-center rounded-[7px] px-1.5 opacity-80 transition-[background-color,opacity] duration-(--k-dur-instant) hover:bg-fg-1/10 hover:opacity-100 [[data-k-density=compact]_&]:top-[23px]"
    >
      <Stats {...sums} />
    </button>
  );
}
