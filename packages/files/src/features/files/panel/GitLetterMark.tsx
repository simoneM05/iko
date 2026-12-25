import { useTranslation } from "react-i18next";
import { kx } from "@thock/ui/kit/primitives";
import type { GitLetter } from "./git-marks";

const LABEL = {
  M: "filesPanel.modified",
  A: "filesPanel.added",
  U: "filesPanel.untracked",
  R: "filesPanel.renamed",
} as const satisfies Record<GitLetter, string>;

export function GitLetterMark({ letter }: { letter: GitLetter }) {
  const { t } = useTranslation();
  const label = t(LABEL[letter]);
  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      className={kx("shrink-0 font-code text-[12px] font-semibold", letter === "A" || letter === "U" ? "text-diff-add-mark" : "text-(--k-low-text)")}
    >
      {letter}
    </span>
  );
}
