/** What is inside an open folder: its name, its look, its group, the engine its
 *  chats start with. Every choice is saved as it is made. */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import Pin from "@thock/ui/icons/pin";
import X from "@thock/ui/icons/x";
import { GrowingCard } from "@thock/ui/components/application/settings/growing-card";
import { CHOICE, FIELD, INK, PILL, PILL_PRIMARY, PILL_QUIET, toneStyle } from "@thock/ui/components/application/settings/page-kit";
import { EngineIcon } from "@thock/ui/components/foundations/icons/engine-icon";
import { PROJECT_ICON_NAMES, ProjectIcon, isProjectIcon } from "@thock/ui/kit/project-icons";
import { useUiPrefs } from "@thock/ui/kit/ui-prefs";
import { DialogTitle } from "@thock/ui/shadcn/dialog";
import { RadioGroup, RadioGroupOption } from "@thock/ui/shadcn/radio-group";
import { cn } from "@thock/ui/shadcn/utils";
import { filterEngineOptions, orderEngineOptions } from "@thock/chat/features/chat/components/engine-options";
import { useChatStore } from "@thock/chat/features/chat/store";
import { useCliNavOrder } from "@thock/ipc/cli-nav-order";
import { worktreeMetaOf, type WorkspaceGroup } from "@thock/ipc";
import type { Project } from "./project-look";
import { SecondPressPill, useSecondPress } from "./second-press";

const SOFT = "text-foreground/78";
const ROUND = "grid size-8 cursor-pointer place-items-center rounded-full outline-none hover:bg-foreground/8 focus-visible:ring-[3px] focus-visible:ring-ring/50";

export interface ProjectActions {
  rename: (project: Project, name: string) => void;
  setIcon: (project: Project, icon: string | null) => void;
  setPinned: (project: Project, pinned: boolean) => void;
  setGroup: (project: Project, groupId: string) => void;
  setEngine: (project: Project, engine: string) => void;
  /** True once it is gone. */
  remove: (project: Project) => Promise<boolean>;
  open: (project: Project) => void;
  bringBack: (project: Project) => void;
}

function Part({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-[18px]">
      <h3 className={cn("mb-2 text-small font-medium", SOFT)}>{title}</h3>
      {children}
    </section>
  );
}

/** Saved on Enter, on leaving the field, and when the card closes; empty gives
 *  the folder its own name back. */
function useName(project: Project, onSave: (name: string) => void) {
  const [name, setName] = useState(project.name);
  const now = useRef({ name, saved: name, onSave });
  now.current.name = name;
  now.current.onSave = onSave;
  const save = () => {
    const { name: next, saved } = now.current;
    if (next.trim() === saved.trim()) return;
    now.current.saved = next.trim() || project.folder;
    now.current.onSave(next);
  };
  const last = useRef(save);
  last.current = save;
  useEffect(() => () => last.current(), []);
  return { name, setName, save };
}

function EngineChoice({ project, onChoose }: { project: Project; onChoose: (engine: string) => void }) {
  const { t } = useTranslation();
  const engines = useChatStore((s) => s.engines);
  const order = useCliNavOrder();
  const everywhere = useUiPrefs().newChatEngine;
  const options = orderEngineOptions(filterEngineOptions(engines, t), order).map(({ id }) => id);
  // The one chosen before is off or not installed any more: shown, not offered.
  const gone = project.engine !== "" && !options.includes(project.engine) ? project.engine : null;
  const nameOf = (id: string) => t(`settings.engines.${id}`, { defaultValue: id }).replace(/ (CLI|Code)\b/, "");
  const choice = (id: string, label: string) => (
    <button key={id} type="button" aria-pressed={project.engine === id} onClick={() => { if (project.engine !== id) onChoose(id); }} className={CHOICE}>
      {id ? <EngineIcon engine={id} size={16} /> : null}
      {label}
    </button>
  );
  return (
    <div className="flex flex-wrap gap-2">
      {choice("", t(everywhere && options.includes(everywhere) ? "pages.projects.card.likeAll" : "pages.projects.card.lastUsed"))}
      {gone ? (
        <button type="button" aria-pressed disabled title={t("pages.projects.card.gone")} className={cn(CHOICE, "cursor-default opacity-60")}>
          <EngineIcon engine={gone} size={16} />
          {nameOf(gone)}
        </button>
      ) : null}
      {options.map((id) => choice(id, nameOf(id)))}
    </div>
  );
}

export function ProjectCard({ project, groups, error, actions, onClosed }: {
  project: Project;
  groups: WorkspaceGroup[];
  error: string | null;
  actions: ProjectActions;
  onClosed: () => void;
}) {
  const { t } = useTranslation();
  const { name, setName, save } = useName(project, (next) => actions.rename(project, next));
  const [removing, setRemoving] = useState(false);
  const shut = useRef<() => void>(() => undefined);
  const second = useSecondPress(() => {
    setRemoving(true);
    void actions.remove(project).then((gone) => {
      if (gone) shut.current();
      else setRemoving(false);
    });
  });
  const { worktrees } = project;
  const title = name.trim() || project.folder;
  const icon = isProjectIcon(project.icon) ? project.icon : "folder";
  const pinLabel = t("pages.projects.card.pin");

  return (
    <GrowingCard tileId={project.id} label={title} lit style={toneStyle(project.color)} view="main" width={480} onClosed={onClosed}>
      {(close) => {
        shut.current = () => close();
        return (
          <>
            <div className="shrink-0 px-5 pt-4 pb-1">
              <div className="flex items-start justify-between">
                <ProjectIcon icon={project.icon} size={26} className={cn("mt-1", INK)} />
                <div className="-mr-1.5 flex items-center gap-2">
                  {project.archived ? null : (
                    <button
                      type="button"
                      aria-pressed={project.pinned}
                      aria-label={pinLabel}
                      title={project.pinned ? t("pages.projects.card.pinned") : pinLabel}
                      onClick={() => actions.setPinned(project, !project.pinned)}
                      className={cn(ROUND, "transition-colors", project.pinned ? "bg-foreground/12 hover:bg-foreground/18" : "text-foreground/60 hover:text-foreground")}
                    >
                      <Pin className="size-[18px]" aria-hidden />
                    </button>
                  )}
                  <button type="button" aria-label={t("common.close")} className={ROUND} onClick={shut.current}><X className="size-4" aria-hidden /></button>
                </div>
              </div>
              <DialogTitle className="mt-3.5 truncate text-[21px] leading-[27px] font-semibold" title={title}>{title}</DialogTitle>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto px-5 pt-1.5 pb-1">
              <p className={cn("text-small wrap-anywhere select-text", SOFT)}>{project.path}</p>
              {project.archived ? <p className="mt-2 text-ui">{t("pages.projects.card.asideNote")}</p> : null}
              <Part title={t("pages.projects.card.name")}>
                <input
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  onBlur={() => {
                    save();
                    if (!name.trim()) setName(project.folder);
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && !event.nativeEvent.isComposing) save();
                  }}
                  aria-label={t("pages.projects.card.name")}
                  placeholder={project.folder}
                  spellCheck={false}
                  autoComplete="off"
                  className={FIELD}
                />
              </Part>
              <Part title={t("pages.projects.card.icon")}>
                <RadioGroup
                  aria-label={t("pages.projects.card.icon")}
                  value={icon}
                  onValueChange={(next) => actions.setIcon(project, next === "folder" ? null : next)}
                  className="grid grid-cols-6 gap-1 min-[480px]:grid-cols-10"
                >
                  {PROJECT_ICON_NAMES.map((id) => {
                    const label = t(`projectIcon.names.${id}`);
                    return (
                      <RadioGroupOption
                        key={id}
                        value={id}
                        aria-label={label}
                        title={label}
                        className={cn(
                          "grid h-10 cursor-pointer place-items-center rounded-[11px] transition-colors",
                          id === icon ? "bg-foreground text-background" : "text-foreground/80 hover:bg-foreground/8 hover:text-foreground",
                        )}
                      >
                        <ProjectIcon icon={id} size={18} />
                      </RadioGroupOption>
                    );
                  })}
                </RadioGroup>
              </Part>
              {groups.length > 0 ? (
                <Part title={t("pages.projects.card.group")}>
                  <div className="flex flex-wrap gap-2">
                    {[...groups, { id: "", name: t("pages.projects.noGroup") }].map((group) => (
                      <button key={group.id} type="button" aria-pressed={project.groupId === group.id} onClick={() => { if (project.groupId !== group.id) actions.setGroup(project, group.id); }} className={cn(CHOICE, "max-w-full")}>
                        <span className="truncate">{group.name}</span>
                      </button>
                    ))}
                  </div>
                </Part>
              ) : null}
              <Part title={t("pages.projects.card.engine")}>
                <EngineChoice project={project} onChoose={(engine) => actions.setEngine(project, engine)} />
              </Part>
            </div>
            {second.armed && worktrees.length > 0 ? (
              <p role="status" className="px-5 pt-3 text-small wrap-anywhere">
                {t("pages.projects.card.worktrees", { count: worktrees.length, names: worktrees.map((w) => worktreeMetaOf(w)?.branch ?? w.name).join(", ") })}
              </p>
            ) : null}
            {error ? <p role="alert" className="px-5 pt-3 text-small wrap-anywhere">{error}</p> : null}
            <div className="flex shrink-0 items-center gap-2 px-5 pt-3.5 pb-[18px]">
              <SecondPressPill
                label={t("pages.projects.card.remove")}
                sure={t("pages.projects.sure")}
                second={second}
                disabled={removing}
                className={cn("-ml-3.5", second.armed ? "" : cn(PILL_QUIET, "font-normal", SOFT))}
              />
              <span role="status" className={cn("flex-1 text-small", SOFT)}>{second.armed && worktrees.length === 0 ? t("pages.projects.card.filesStay") : null}</span>
              <button type="button" className={cn(PILL, PILL_PRIMARY)} onClick={() => (project.archived ? actions.bringBack(project) : close(() => actions.open(project)))}>
                {t(project.archived ? "pages.projects.card.bringBack" : "pages.projects.card.open")}
              </button>
            </div>
          </>
        );
      }}
    </GrowingCard>
  );
}
