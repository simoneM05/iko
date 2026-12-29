import { ipc, type WorkspaceGroup } from "@thock/ipc";
import { errorText } from "@thock/ipc/errors";
import i18n from "@thock/i18n";
import { newId } from "@thock/ipc/id";
import { pruneMentionIndex } from "@thock/files/features/files/mention-files";
import { pruneSlashCommands } from "@thock/agents/features/skills/slash-commands";
import { parseDraftSessionKey, persistTabs, sessionKey, type ActiveSession } from "./persistence";
import { persistSettings } from "./settings-persist";
import { dropComposerState } from "./attachments";
import { withoutPendingPlanReviews } from "./plan-review";
import { setChatOrder } from "../chat-order";
import type { ChatStore } from "./types";
import type { StoreGet, StoreSet } from "./context";

/**
 * Workspace and sidebar management: workspace list ops and the sidebar's
 * groups / aliases / archived section (all persisted in app settings).
 */

export interface WorkspaceDeps {
  set: StoreSet;
  get: StoreGet;
  activateTab: (tab: ActiveSession | null) => void;
  forgetClosedTabs: (keys: Set<string>) => void;
}

export function createWorkspaceActions(
  deps: WorkspaceDeps,
): Pick<
  ChatStore,
  | "refreshWorkspaces"
  | "addWorkspaces"
  | "reorderWorkspaces"
  | "setWorkspacePinned"
  | "setWorkspaceIcon"
  | "removeWorkspace"
  | "createWorkspaceGroup"
  | "renameWorkspaceGroup"
  | "reorderWorkspaceGroups"
  | "deleteWorkspaceGroup"
  | "assignWorkspaceGroup"
  | "setWorkspaceDefaultEngine"
  | "setWorkspaceAlias"
  | "setWorkspaceArchived"
> {
  const { set, get, activateTab, forgetClosedTabs } = deps;

  return {
    refreshWorkspaces: async () => {
      const workspaces = await ipc.listWorkspaces().catch(() => null);
      if (workspaces) set({ workspaces });
    },

    addWorkspaces: async (paths) => {
      // "Add workspace" supports picking several directories at once: upsert one by one, then re-read the list only once on success
      // (N refreshWorkspaces calls would make the sidebar flash in row by row). One failing directory doesn't block the others -
      // the user picked N, and N-1 succeeding is still progress; failure reasons are collected into actionError
      // (ErrorBanner is whitespace-pre-wrap, so multiple reasons show one per line). Returns the paths actually registered,
      // so the caller decides whether to go on and open a session - on failure only actionError is set and the path list is
      // empty, so "New chat" with zero workspaces never opens a pending session pointing at an unregistered directory.
      const unique = [
        ...new Set(paths.map((path) => path.trim()).filter(Boolean)),
      ];
      if (unique.length === 0) return [];
      const added: string[] = [];
      const failures: string[] = [];
      for (const path of unique) {
        try {
          await ipc.addWorkspace(path);
          added.push(path);
        } catch (error) {
          failures.push(errorText(error));
        }
      }
      if (added.length > 0) await get().refreshWorkspaces();
      set({ actionError: failures.length > 0 ? failures.join("\n") : null });
      return added;
    },

    reorderWorkspaces: async (ids) => {
      // Optimistic: listed ids first in the given order, the rest keep their
      // relative order after them.
      const order = new Map(ids.map((id, index) => [id, index]));
      set((s) => ({
        workspaces: [...s.workspaces].sort(
          (a, b) =>
            (order.get(a.id) ?? Number.MAX_SAFE_INTEGER) -
            (order.get(b.id) ?? Number.MAX_SAFE_INTEGER),
        ),
      }));
      try {
        await ipc.reorderWorkspaces(ids);
      } catch {
        await get().refreshWorkspaces();
      }
    },

    setWorkspacePinned: async (id, pinned) => {
      const previous = get().workspaces.find((w) => w.id === id)?.pinned ?? false;
      set((s) => ({
        workspaces: s.workspaces.map((w) => w.id === id ? { ...w, pinned } : w),
      }));
      try {
        await ipc.setWorkspacePinned(id, pinned);
        set({ actionError: null });
      } catch (error) {
        set((s) => ({
          workspaces: s.workspaces.map((w) => w.id === id ? { ...w, pinned: previous } : w),
        }));
        await get().refreshWorkspaces();
        set({ actionError: i18n.t("chat.pinWorkspaceFailed", { message: errorText(error) }) });
      }
    },

    setWorkspaceIcon: async (id, icon) => {
      const previous = get().workspaces.find((w) => w.id === id)?.icon ?? null;
      set((s) => ({
        workspaces: s.workspaces.map((w) => w.id === id ? { ...w, icon } : w),
      }));
      try {
        await ipc.setWorkspaceIcon(id, icon);
        set({ actionError: null });
      } catch (error) {
        set((s) => ({
          workspaces: s.workspaces.map((w) => w.id === id ? { ...w, icon: previous } : w),
        }));
        set({ actionError: i18n.t("chat.setWorkspaceIconFailed", { message: errorText(error) }) });
      }
    },

    removeWorkspace: async (id) => {
      try {
        const removedPath = get().workspaces.find((w) => w.id === id)?.path;
        await ipc.removeWorkspace(id);
        await get().refreshWorkspaces();
        set({ actionError: null });
        setChatOrder(id, null);
        if (!removedPath) return;
        // The composer's per-root picker caches die with the workspace.
        pruneMentionIndex(removedPath);
        pruneSlashCommands(removedPath);
        // Evict cached session state belonging to the removed workspace:
        // real session keys come from the list cache, pending-chat keys
        // carry the path in the key itself.
        const dead = new Set<string>();
        for (const sess of get().sessions) {
          if (sess.workspacePath === removedPath) {
            dead.add(sessionKey(sess.engine, sess.sessionId, ""));
          }
        }
        const current = get();
        for (const tab of current.openTabs) {
          if (tab.workspacePath === removedPath) dead.add(sessionKey(tab.engine, tab.sessionId, removedPath));
        }
        for (const [key, reviews] of Object.entries(current.pendingPlanReviewsByKey)) {
          if (reviews.some((review) => review.workspacePath === removedPath)) dead.add(key);
        }
        for (const key of [
          ...Object.keys(current.bySession),
          ...Object.keys(current.drafts),
          ...Object.keys(current.unseen),
          // A pending chat may hold only pictures: no draft, no session yet.
          ...Object.keys(current.composerAttachments),
        ]) {
          if (parseDraftSessionKey(key)?.workspacePath === removedPath) {
            dead.add(key);
          }
        }
        // A native session key omits the path. Keep shared state while a
        // second workspace still has the same conversation open.
        for (const tab of current.openTabs) {
          if (tab.workspacePath !== removedPath) {
            dead.delete(sessionKey(tab.engine, tab.sessionId, tab.workspacePath));
          }
        }
        if (dead.size > 0) {
          forgetClosedTabs(dead);
          set((s) => {
            const bySession = { ...s.bySession };
            const drafts = { ...s.drafts };
            const unseen = { ...s.unseen };
            for (const key of dead) {
              delete bySession[key];
              delete drafts[key];
              delete unseen[key];
            }
            return {
              bySession,
              pendingPlanReviewsByKey: withoutPendingPlanReviews(s.pendingPlanReviewsByKey, dead),
              drafts,
              unseen,
              ...dropComposerState(s, dead, removedPath),
            };
          });
        } else {
          // A closed, still-empty draft may have a picker or import in flight.
          set((s) => dropComposerState(s, dead, removedPath));
        }
        const openTabs = get().openTabs.filter(
          (t) => t.workspacePath !== removedPath,
        );
        set({ openTabs });
        const active = get().active;
        if (active && active.workspacePath === removedPath) {
          activateTab(openTabs[0] ?? null);
        } else {
          persistTabs(openTabs, active);
        }
      } catch (error) {
        set({ actionError: errorText(error) });
      }
    },

    createWorkspaceGroup: async (name) => {
      const trimmed = name.trim();
      if (!trimmed) throw new Error("Group name is required.");
      const current = get().workspaceGroups;
      if (current.some((g) => g.name === trimmed)) {
        throw new Error("Group name already exists.");
      }
      const group: WorkspaceGroup = {
        id: newId(),
        name: trimmed,
        sortOrder:
          current.reduce((max, g) => Math.max(max, g.sortOrder ?? -1), -1) + 1,
      };
      const workspaceGroups = [...current, group];
      set({ workspaceGroups });
      await persistSettings((settings) => ({
        workspaceGroups: [...(settings.workspaceGroups ?? []), group],
      }));
      return group;
    },
    renameWorkspaceGroup: async (id, name) => {
      const trimmed = name.trim();
      if (!trimmed) throw new Error("Group name is required.");
      const current = get().workspaceGroups;
      if (current.some((g) => g.id !== id && g.name === trimmed)) {
        throw new Error("Group name already exists.");
      }
      set({
        workspaceGroups: current.map((g) =>
          g.id === id ? { ...g, name: trimmed } : g,
        ),
      });
      await persistSettings((settings) => ({
        workspaceGroups: (settings.workspaceGroups ?? []).map((g) =>
          g.id === id ? { ...g, name: trimmed } : g,
        ),
      }));
      return true;
    },
    reorderWorkspaceGroups: async (orderedIds) => {
      const current = get().workspaceGroups;
      const byId = new Map(current.map((g) => [g.id, g]));
      const ordered = orderedIds
        .map((id) => byId.get(id))
        .filter((g): g is WorkspaceGroup => Boolean(g));
      // Groups missing from the submitted order keep trailing positions.
      const orderedIdSet = new Set(orderedIds);
      const rest = current.filter((g) => !orderedIdSet.has(g.id));
      const workspaceGroups = [...ordered, ...rest].map((g, i) => ({
        ...g,
        sortOrder: i,
      }));
      set({ workspaceGroups });
      await persistSettings(() => ({ workspaceGroups }));
    },
    deleteWorkspaceGroup: async (id) => {
      const affected = get().workspaces.filter((w) => w.groupId === id);
      const workspaceGroups = get().workspaceGroups.filter((g) => g.id !== id);
      set({
        workspaceGroups,
        workspaces: get().workspaces.map((w) =>
          w.groupId === id ? { ...w, groupId: null } : w,
        ),
      });
      await persistSettings((settings) => ({
        workspaceGroups: (settings.workspaceGroups ?? []).filter(
          (g) => g.id !== id,
        ),
      }));
      // Members of the deleted group fall back to ungrouped.
      await Promise.all(
        affected.map((w) => ipc.setWorkspaceGroup(w.id, null).catch(() => {})),
      );
    },
    assignWorkspaceGroup: async (workspaceId, groupId) => {
      const valid =
        groupId && get().workspaceGroups.some((g) => g.id === groupId);
      const resolved = valid ? groupId : null;
      set({
        workspaces: get().workspaces.map((w) =>
          w.id === workspaceId ? { ...w, groupId: resolved } : w,
        ),
      });
      try {
        await ipc.setWorkspaceGroup(workspaceId, resolved);
      } catch (error) {
        // Roll back to the persisted truth.
        await get().refreshWorkspaces();
        throw error;
      }
    },
    setWorkspaceDefaultEngine: async (workspaceId, engine) => {
      const workspaceDefaultEngines = await ipc.setWorkspaceDefaultEngine(workspaceId, engine);
      set({ workspaceDefaultEngines });
    },
    setWorkspaceAlias: async (workspaceId, alias) => {
      // An alias equal to the folder name is no alias at all — same rule the
      // sidebar display applies — so it clears the entry instead of storing.
      const name = get().workspaces.find((w) => w.id === workspaceId)?.name;
      const trimmed = alias?.trim() ?? "";
      const resolved = trimmed && trimmed !== name ? trimmed : null;
      const workspaceAliases = { ...get().workspaceAliases };
      if (resolved) workspaceAliases[workspaceId] = resolved;
      else delete workspaceAliases[workspaceId];
      set({ workspaceAliases });
      await persistSettings((settings) => {
        const next = { ...(settings.workspaceAliases ?? {}) };
        if (resolved) next[workspaceId] = resolved;
        else delete next[workspaceId];
        return { workspaceAliases: next };
      });
    },
    setWorkspaceArchived: async (workspaceId, archived) => {
      const current = get().archivedWorkspaces;
      const archivedWorkspaces = archived
        ? current.includes(workspaceId)
          ? current
          : [...current, workspaceId]
        : current.filter((id) => id !== workspaceId);
      if (archivedWorkspaces === current) return;
      set({ archivedWorkspaces });
      await persistSettings((settings) => {
        const next = (settings.archivedWorkspaces ?? []).filter(
          (id) => id !== workspaceId,
        );
        if (archived) next.push(workspaceId);
        return { archivedWorkspaces: next };
      });
    },
  };
}
