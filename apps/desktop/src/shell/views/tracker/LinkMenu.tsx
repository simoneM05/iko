import { useTranslation } from "react-i18next";
import type { IconType } from "@thock/ui/icons/icon";
import ArrowRight from "@thock/ui/icons/arrow-right";
import CornerDownRight from "@thock/ui/icons/corner-down-right";
import Unlink from "@thock/ui/icons/unlink";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@thock/ui/shadcn/dropdown-menu";
import { linkChoices, type IssueIndex, type LinkChoice } from "./map";
import type { LinkDrop } from "./use-link-drag";

const ICON: Record<LinkChoice["kind"], IconType> = { before: ArrowRight, after: ArrowRight, part: CornerDownRight, unlink: Unlink };

/** What dropping one issue on another means: asked where it was dropped, as a
 *  drag alone does not say which comes first. Nothing is sent before a pick. */
export function LinkMenu(props: { drop: LinkDrop; index: IssueIndex; onPick: (choice: LinkChoice) => void; onClose: () => void }) {
  const { t } = useTranslation();
  const { from, to, x, y } = props.drop;
  return (
    <DropdownMenu open onOpenChange={(open) => !open && props.onClose()}>
      <DropdownMenuTrigger asChild>
        <span aria-hidden className="fixed size-0" style={{ left: x, top: y }} />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="min-w-60" aria-label={t("views.tracker.link.title", { from, to })}>
        <DropdownMenuLabel>{t("views.tracker.link.title", { from, to })}</DropdownMenuLabel>
        {linkChoices(from, to, props.index).map((choice) => {
          const Glyph = ICON[choice.kind];
          const parent = props.index.byNumber.get(from)?.parent;
          const moves = choice.kind === "part" && parent != null;
          return (
            <DropdownMenuItem key={choice.kind} onSelect={() => props.onPick(choice)}>
              <Glyph aria-hidden />
              {t(`views.tracker.link.${moves ? "move" : choice.kind}`, { from, to, parent })}
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
