/** A project as a folder in its colour, with the last chat's title on the
 *  sheet that sticks out; an empty one has no sheet. */
import type { PointerEvent } from "react";
import { useTranslation } from "react-i18next";
import FolderPlus from "@thock/ui/icons/folder-plus";
import Pin from "@thock/ui/icons/pin";
import { FOCUS, INK, LIT, ON_TONE, toneStyle } from "@thock/ui/components/application/settings/page-kit";
import { EngineIcon } from "@thock/ui/components/foundations/icons/engine-icon";
import { ProjectIcon } from "@thock/ui/kit/project-icons";
import { cn } from "@thock/ui/shadcn/utils";
import { sessionTitle } from "@thock/ipc/session-title";
import { useProjectLine, type Project } from "./project-look";

const FRAME = "group/folder relative h-[176px] min-[480px]:h-[188px]";
const BACK = "bg-[color-mix(in_oklab,var(--svc)_37%,#fff)] dark:bg-[color-mix(in_oklab,var(--svc)_56%,oklch(0.2_0_0))]";
const FRONT_HOVER = "group-hover/folder:bg-[color-mix(in_oklab,var(--svc)_24%,#fff)] dark:group-hover/folder:bg-[color-mix(in_oklab,var(--svc)_43%,oklch(0.2_0_0))]";

export function ProjectFolder({ project, onOpen, onGrab }: {
  project: Project;
  onOpen: () => void;
  onGrab: (element: HTMLElement, event: PointerEvent) => void;
}) {
  const { t } = useTranslation();
  const line = useProjectLine()(project);
  const { name, last } = project;
  const title = last ? sessionTitle(last, t("chat.untitledSession")) : null;
  return (
    <li
      data-tile={project.id}
      style={toneStyle(project.color)}
      className={FRAME}
      onPointerDown={(event) => {
        // With a finger a move is a scroll; the card has the group too.
        if (event.button === 0 && event.pointerType !== "touch") onGrab(event.currentTarget, event);
      }}
    >
      <button
        type="button"
        aria-haspopup="dialog"
        aria-label={title ? t("pages.projects.folderLast", { name, line, title }) : t("pages.projects.folder", { name, line })}
        onClick={onOpen}
        className={cn("absolute inset-0 w-full cursor-pointer rounded-[18px] text-left", FOCUS)}
      >
        <span className={cn("absolute inset-x-0 top-3 bottom-0 rounded-[4px_16px_18px_18px]", BACK)} />
        <span className={cn("absolute top-0 left-0 h-6 w-[42%] rounded-t-xl", BACK)} />
        {title ? (
          <span className="absolute inset-x-3 top-6 h-[70px] truncate rounded-t-[10px] bg-white px-3 py-[9px] text-[12.5px] leading-[17px] text-[#3a3a3a] transition-transform duration-[280ms] ease-[cubic-bezier(.2,.9,.25,1)] group-hover/folder:-translate-y-[7px] motion-reduce:transition-none motion-reduce:group-hover/folder:translate-y-0 dark:bg-[oklch(0.93_0_0)] dark:text-[#2b2b2b]">
            {title}
          </span>
        ) : null}
        <span className={cn("absolute inset-x-0 top-[58px] bottom-0 flex flex-col items-start rounded-[14px_14px_18px_18px] px-4 py-3.5 transition-colors duration-200 motion-reduce:transition-none", LIT, FRONT_HOVER)}>
          <ProjectIcon icon={project.icon} size={26} className={INK} />
          <span className="mt-auto max-w-full truncate text-base leading-[21px] font-semibold" title={name}>{name}</span>
          <span className={cn("max-w-full truncate text-small", ON_TONE)}>{line}</span>
          <span className="absolute top-3.5 right-3.5 flex items-center gap-[9px]">
            {project.engine ? <EngineIcon engine={project.engine} size={16} /> : null}
            {project.pinned ? <Pin className="size-4" aria-hidden /> : null}
          </span>
        </span>
      </button>
    </li>
  );
}

export function NewFolder({ busy, onAdd }: { busy: boolean; onAdd: () => void }) {
  const { t } = useTranslation();
  return (
    <li className={FRAME}>
      <button
        type="button"
        disabled={busy}
        title={t("chat.addWorkspaceHint")}
        aria-label={t("pages.projects.add")}
        onClick={onAdd}
        className={cn("absolute inset-x-0 top-3 bottom-0 flex cursor-pointer flex-col items-center justify-center gap-2.5 rounded-[18px] text-ui font-medium text-muted-foreground shadow-[inset_0_0_0_1.5px_var(--border)] transition-[color,box-shadow] duration-150 hover:text-foreground hover:shadow-[inset_0_0_0_1.5px_color-mix(in_oklab,var(--foreground)_30%,transparent)]", FOCUS)}
      >
        <FolderPlus className="size-6" aria-hidden />
        {t("pages.projects.add")}
      </button>
    </li>
  );
}
