import Bot from "@thock/ui/icons/bot";
import Brain from "@thock/ui/icons/brain";
import Globe from "@thock/ui/icons/globe";
import LoaderCircle from "@thock/ui/icons/loader-circle";
import Pencil from "@thock/ui/icons/pencil";
import Search from "@thock/ui/icons/search";
import FileText from "@thock/ui/icons/file-text";
import Terminal from "@thock/ui/icons/terminal";
import TriangleAlert from "@thock/ui/icons/triangle-alert";
import Wrench from "@thock/ui/icons/wrench";
import type { IconType } from "@thock/ui/icons/icon";
import type { StepPlace } from "./thread-view";
import type { ToolKind } from "./tool-line";

const ICONS: Record<ToolKind, IconType> = {
  thinking: Brain, edit: Pencil, shell: Terminal, read: FileText,
  search: Search, web: Globe, agent: Bot, other: Wrench,
};

/** Free width each side of the column needs for the icons of the steps. */
export const THREAD_RAIL_SPACE = 40;

/** The line that joins the steps and the icon of each, in the margin: every
 *  text of the chat keeps the same left edge. */
export function ThreadRail({ step }: { step: StepPlace }) {
  const Icon = step.failed ? TriangleAlert : step.icon ? ICONS[step.icon] : null;
  return (
    <span aria-hidden className="pointer-events-none absolute inset-y-0 -left-[30px] w-[23px]">
      {!(step.last && (step.first || step.joined)) && (
        <span
          data-thread-line=""
          className="absolute left-[11px] w-px bg-separator-border"
          style={{ top: step.first ? 20 : 0, ...(step.last ? { height: 20 } : { bottom: 0 }) }}
        />
      )}
      {Icon && (
        <span className="absolute top-2 left-0 flex h-6 w-[23px] items-center justify-center bg-background-primary-default">
          {step.current
            ? <LoaderCircle className="size-4 animate-spin text-text-primary motion-reduce:animate-none" />
            : <Icon className={step.failed ? "size-4 text-text-error-primary" : "size-4 text-foreground-icon-tertiary"} />}
        </span>
      )}
    </span>
  );
}
