import { useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import { useTranslation } from "react-i18next";
import { HeaderActions, PILL } from "@thock/ui/components/application/settings/page-kit";
import { sortedWorkspaceGroups, useChatStore } from "@thock/chat/features/chat/store";
import { errorText } from "@thock/ipc/errors";
import { pickDirectories } from "@thock/ipc/platform";
import { isWeb } from "@thock/ipc/transport";
import { useTerminalStore } from "@thock/terminal/features/terminal/store";
import { dismissCenterSurfaces } from "@thock/workbench/features/chat/center-surfaces";
import { dragOnto, moveTo } from "./project-drag";
import { useProjects, type Project } from "./project-look";
import { ProjectCard, type ProjectActions } from "./ProjectCard";
import { NewFolder, ProjectFolder } from "./ProjectFolder";
import { EmptyGroup, LooseProjects, NewGroup, ProjectGroup } from "./ProjectGroup";

/** Runs a store action and returns why it failed. Some throw, some leave the
 *  reason in `actionError`, which only the chat page shows: it is told here,
 *  so it is taken away from there. */
async function failureOf(work: () => Promise<unknown>): Promise<string | null> {
  const before = useChatStore.getState().actionError;
  useChatStore.setState({ actionError: null });
  try {
    await work();
    return useChatStore.getState().actionError;
  } catch (error) {
    return errorText(error);
  } finally {
    useChatStore.setState({ actionError: before });
  }
}

/** Leaves the settings for the project: its last chat, or a new one. */
function openProject({ path, last }: Project) {
  const store = useChatStore.getState();
  if (last) {
    dismissCenterSurfaces();
    void store.selectSession(last.engine, last.sessionId, last.workspacePath);
  } else store.startNewChat(path, undefined, dismissCenterSurfaces);
  window.location.hash = "#/";
}

/** Its worktrees go first, one at a time: every removal reads the list again.
 *  Stops at the first that fails. Nothing is deleted from the disk. */
async function removeProject(project: Project): Promise<string | null> {
  for (const { id, path } of [...project.worktrees, project]) {
    useTerminalStore.getState().removeWorkspace(path);
    const failure = await failureOf(() => useChatStore.getState().removeWorkspace(id));
    if (failure !== null) return failure;
  }
  return null;
}

/** What went wrong: in which project, or in which group ("" = the loose ones). */
type Problem = { project?: string; group?: string; text: string };

/**
 * Settings › Projects: the projects as folders, in their groups. Everything is
 * written through the chat store, so the sidebar follows at once. A folder can
 * be dragged to another group and a group to another place; the card of the
 * folder and the arrow keys on the group's handle do the same.
 */
export function WorkspacesSection() {
  const { t } = useTranslation();
  const { projects } = useProjects();
  const stored = useChatStore((s) => s.workspaceGroups);
  const [naming, setNaming] = useState(false);
  /** Name of a group just made, first in the list before the store agrees. */
  const [newest, setNewest] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [moved, setMoved] = useState("");
  const page = useRef<HTMLDivElement>(null);
  const cancelDrag = useRef<() => void>(() => undefined);
  const keepGrip = useRef<string | null>(null);
  useEffect(() => () => cancelDrag.current(), []);

  const groups = useMemo(() => {
    const sorted = sortedWorkspaceGroups(stored);
    return newest === null ? sorted : [...sorted.filter((g) => g.name === newest), ...sorted.filter((g) => g.name !== newest)];
  }, [stored, newest]);
  const ids = groups.map((group) => group.id);

  // Moving a group in the page takes the focus off its handle.
  useLayoutEffect(() => {
    const id = keepGrip.current;
    keepGrip.current = null;
    if (id === null) return;
    [...(page.current?.querySelectorAll<HTMLElement>("[data-group-grip]") ?? [])].find((grip) => grip.dataset.groupGrip === id)?.focus();
  }, [groups]);

  const attempt = async (where: Omit<Problem, "text">, work: () => Promise<unknown>) => {
    setProblem(null);
    const text = await failureOf(work);
    if (text !== null) setProblem({ ...where, text });
    return text === null;
  };
  const store = useChatStore.getState;

  const check = (except?: string) => (name: string) =>
    !name ? t("pages.projects.nameMissing")
      : groups.some((g) => g.id !== except && g.name === name) ? t("pages.projects.nameTaken")
        : null;

  const createGroup = async (name: string) => {
    setNaming(false);
    setNewest(name);
    await attempt({ group: "" }, async () => {
      const group = await store().createWorkspaceGroup(name);
      if (!group) return;
      const others = sortedWorkspaceGroups(store().workspaceGroups).map((g) => g.id).filter((id) => id !== group.id);
      await store().reorderWorkspaceGroups([group.id, ...others]);
    });
    setNewest(null);
  };

  const moveGroup = (id: string, over: string) => {
    const next = moveTo(ids, id, over);
    if (next === ids) return;
    setMoved(t("pages.projects.movedTo", { name: groups.find((g) => g.id === id)?.name, place: next.indexOf(id) + 1, total: next.length }));
    void attempt({ group: id }, () => store().reorderWorkspaceGroups(next));
  };

  const setGroup = (project: Project, groupId: string) =>
    void attempt({ project: project.id, group: project.groupId }, () => store().assignWorkspaceGroup(project.id, groupId || null));

  const actions: ProjectActions = {
    rename: (project, name) => void attempt({ project: project.id }, () => store().setWorkspaceAlias(project.id, name)),
    setIcon: (project, icon) => void attempt({ project: project.id }, () => store().setWorkspaceIcon(project.id, icon)),
    setPinned: (project, pinned) => void attempt({ project: project.id }, () => store().setWorkspacePinned(project.id, pinned)),
    setGroup,
    setEngine: (project, engine) => void attempt({ project: project.id }, () => store().setWorkspaceDefaultEngine(project.id, engine)),
    remove: async (project) => {
      setProblem(null);
      const text = await removeProject(project);
      if (text !== null) setProblem({ project: project.id, text });
      return text === null;
    },
    open: openProject,
    bringBack: (project) => void attempt({ project: project.id }, () => store().setWorkspaceArchived(project.id, false)),
  };

  const addFolders = async () => {
    setAdding(true);
    await attempt({ group: "" }, async () => {
      const paths = await pickDirectories(t("chat.addWorkspace"));
      if (paths.length > 0) await store().addWorkspaces(paths);
    });
    setAdding(false);
  };

  const grabProject = (project: Project) => (element: HTMLElement, event: PointerEvent) => {
    cancelDrag.current = dragOnto(element, event, {
      takes: (place) => place !== project.groupId,
      onDrop: (place) => setGroup(project, place),
    });
  };
  const grabGroup = (id: string) => (element: HTMLElement, event: PointerEvent) => {
    cancelDrag.current = dragOnto(element, event, {
      takes: (place) => place !== "" && place !== id,
      onDrop: (place) => moveGroup(id, place),
    });
  };

  const inGroup = (id: string) => projects.filter((project) => project.groupId === id);
  const folders = (list: Project[]) =>
    list.map((project) => (
      <ProjectFolder key={project.id} project={project} onOpen={() => { setProblem(null); setOpenId(project.id); }} onGrab={grabProject(project)} />
    ));
  const open = projects.find((project) => project.id === openId) ?? null;
  // One project's trouble is told in its card; with the card closed, in its group.
  const troubled = problem?.project === undefined ? null : projects.find((project) => project.id === problem.project);
  const problemIn = (group: string) =>
    problem && !open && (troubled ? troubled.groupId : problem.group ?? "") === group ? problem.text : null;

  return (
    <div ref={page} className="pb-14">
      <HeaderActions>
        <button
          type="button"
          className={PILL}
          // Already naming one: the press must not take the field's focus.
          onPointerDown={(event) => { if (naming) event.preventDefault(); }}
          onClick={() => setNaming(true)}
        >
          {t("pages.projects.newGroup")}
        </button>
      </HeaderActions>
      <p role="status" className="sr-only">{moved}</p>

      <div className="flex flex-col gap-[26px]">
        <div data-setting-anchor="workspaceGroups" className="flex flex-col gap-[26px] empty:hidden">
          {naming ? <NewGroup check={check()} onSave={(name) => void createGroup(name)} onGiveUp={() => setNaming(false)} /> : null}
          {groups.map((group) => {
            const members = inGroup(group.id);
            return (
              <ProjectGroup
                key={group.id}
                id={group.id}
                name={group.name}
                count={members.length}
                check={check(group.id)}
                problem={problemIn(group.id)}
                onRename={(name) => void attempt({ group: group.id }, () => store().renameWorkspaceGroup(group.id, name))}
                onDelete={() => void attempt({ group: "" }, () => store().deleteWorkspaceGroup(group.id))}
                onGrab={grabGroup(group.id)}
                onStep={(by) => {
                  const over = ids[ids.indexOf(group.id) + by];
                  if (!over) return;
                  keepGrip.current = group.id;
                  moveGroup(group.id, over);
                }}
              >
                {members.length > 0 ? folders(members) : <EmptyGroup />}
              </ProjectGroup>
            );
          })}
        </div>
        <LooseProjects title={t(groups.length > 0 ? "pages.projects.noGroup" : "pages.projects.yours")} quiet={groups.length > 0} problem={problemIn("")}>
          {folders(inGroup(""))}
          {/* The browser has no folder picker, as in the sidebar. */}
          {isWeb ? null : <NewFolder busy={adding} onAdd={() => void addFolders()} />}
        </LooseProjects>
      </div>

      {open ? (
        <ProjectCard
          key={open.id}
          project={open}
          groups={groups}
          error={problem?.project === open.id ? problem.text : null}
          actions={actions}
          onClosed={() => setOpenId(null)}
        />
      ) : null}
    </div>
  );
}
