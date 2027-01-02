import type { MouseEvent } from "react";
import { useTranslation } from "react-i18next";
import { EngineIcon } from "@thock/ui/components/foundations/icons/engine-icon";
import { Icon, IconButton, kx } from "@thock/ui/kit/primitives";
import { WINDOW_TOP } from "./GitWindow";
import { CloseWindow, ListButton } from "./WindowButtons";
import type { Work } from "./work";

/** The top of the window of a branch: what it is, and who works on it. */
export function BranchHead({ name, work, onMore, onClose }: {
  name: string;
  work?: Work;
  onMore: (event: MouseEvent<HTMLElement>) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  return (
    <header {...WINDOW_TOP} className="flex h-12 shrink-0 items-center gap-2 border-b border-line-subtle pr-3 pl-4">
      <ListButton />
      <Icon name="branch" className="size-[13px] shrink-0 text-fg-3" />
      <h2 className="min-w-0 truncate text-ui font-semibold text-fg-1" title={name}>{name}</h2>
      {work && (
        <span className="ml-3 flex min-w-0 items-center gap-1.5 text-[length:var(--k-text-row)] text-fg-3">
          <EngineIcon engine={work.engine} size={14} className="shrink-0" />
          <span className={kx("truncate", work.working && "k-title-light")}>{work.title}</span>
        </span>
      )}
      <span className="ml-auto flex shrink-0 items-center gap-1">
        <IconButton icon="more" size="sm" label={t("git.moreActions")} onClick={onMore} />
        <CloseWindow onClose={onClose} />
      </span>
    </header>
  );
}
