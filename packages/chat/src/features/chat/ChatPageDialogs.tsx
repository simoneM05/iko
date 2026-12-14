import { WorkspaceEngineDialog } from "./WorkspaceEngineDialog";
import { useTranslation } from "react-i18next";
import { useShallow } from "zustand/react/shallow";
import { ConfirmDialog, ConfirmPopover, PromptDialog } from "@thock/ui/components/dialogs";
import { fileName, useFilesStore } from "@thock/files/features/files/store";
import { WorktreeCreateDialog } from "@thock/git/features/worktree/WorktreeCreateDialog";
import { DeleteWorktreeDialog } from "@thock/git/features/worktree/DeleteWorktreeDialog";
import { useTerminalStore } from "@thock/terminal/features/terminal/store";
import { worktreeMetaOf, type SessionMeta } from "@thock/ipc";
import { useChatStore } from "./store";

/** Modal dialogs owned by the chat page. */
export type ChatPageDialog =
  | { kind: "rename"; session: SessionMeta }
  // anchor: pointer position of the delete click — the confirmation opens
  // next to the cursor (ConfirmPopover) instead of screen center; absent
  // (keyboard/no recent pointer) falls back to the centered ConfirmDialog.
  | { kind: "delete"; session: SessionMeta; anchor?: { x: number; y: number } }
  | { kind: "removeWorkspace"; workspaceId: string }
  | { kind: "workspaceAlias"; workspaceId: string }
  /** New worktree (the target is the parent repo workspace with this id). */
  | { kind: "createWorktree"; workspaceId: string }
  /** Tiered confirmation for deleting a worktree child workspace. */
  | { kind: "deleteWorktree"; workspaceId: string }
  /** Cascade confirmation when archiving a parent workspace with worktree children. */
  | { kind: "archiveWorkspace"; workspaceId: string }
  | { kind: "closeFile"; path: string };

/** Session rename/delete, dirty-file close, and workspace removal
 * confirmations, rendered above the chat page. */
export function ChatPageDialogs({
  dialog,
  onClose,
}: {
  dialog: ChatPageDialog | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { renameSession, removeWorkspace, setWorkspaceAlias, setWorkspaceArchived } = useChatStore(
    useShallow((s) => ({
      renameSession: s.renameSession,
      removeWorkspace: s.removeWorkspace,
      setWorkspaceAlias: s.setWorkspaceAlias,
      setWorkspaceArchived: s.setWorkspaceArchived,
    })),
  );
  const unavailable = useChatStore((s) => s.unavailableNewChat);
  const dismissUnavailable = useChatStore((s) => s.dismissUnavailableNewChat);
  const workspaces = useChatStore((s) => s.workspaces);
  const workspaceAliases = useChatStore((s) => s.workspaceAliases);
  const closeFile = useFilesStore((s) => s.closeFile);
  const dirtyFileName = useFilesStore((s) => dialog?.kind === "closeFile" ? s.fileStates[dialog.path]?.name ?? fileName(dialog.path) : "");
  const removeTerminalWorkspace = useTerminalStore((s) => s.removeWorkspace);

  return (
    <>
      {unavailable && <WorkspaceEngineDialog key={unavailable.workspacePath} unavailable={unavailable} onClose={dismissUnavailable} />}
      {dialog?.kind === "rename" && (
        <PromptDialog
          title={t("chat.renameSession")}
          initial={dialog.session.customTitle || dialog.session.title}
          allowEmpty={dialog.session.engine === "claude" && !dialog.session.remote}
          hint={dialog.session.engine === "claude" && !dialog.session.remote ? t("chat.renameClaudeSessionHint") : undefined}
          onSubmit={(title) => {
            onClose();
            void renameSession(dialog.session.engine, dialog.session.sessionId, title);
          }}
          onCancel={onClose}
        />
      )}
      {dialog?.kind === "delete" && (
        <DeleteSessionConfirm dialog={dialog} onClose={onClose} />
      )}
      {dialog?.kind === "closeFile" && (
        <ConfirmDialog
          danger
          message={t("files.confirmCloseDirty", { name: dirtyFileName })}
          onConfirm={() => {
            closeFile(dialog.path);
            onClose();
          }}
          onCancel={onClose}
        />
      )}
      {dialog?.kind === "workspaceAlias" && (
        <PromptDialog
          allowEmpty
          title={t("chat.workspaceAliasTitle")}
          hint={t("chat.workspaceAliasHint")}
          placeholder={t("chat.workspaceAliasPlaceholder")}
          initial={workspaceAliases[dialog.workspaceId] ?? ""}
          onSubmit={(alias) => {
            onClose();
            void setWorkspaceAlias(dialog.workspaceId, alias);
          }}
          onCancel={onClose}
        />
      )}
      {dialog?.kind === "createWorktree" &&
        (() => {
          const parent = workspaces.find((w) => w.id === dialog.workspaceId);
          return parent ? (
            <WorktreeCreateDialog parent={parent} onClose={onClose} />
          ) : null;
        })()}
      {dialog?.kind === "deleteWorktree" &&
        (() => {
          const workspace = workspaces.find((w) => w.id === dialog.workspaceId);
          return workspace ? (
            <DeleteWorktreeDialog workspace={workspace} onClose={onClose} />
          ) : null;
        })()}
      {dialog?.kind === "removeWorkspace" &&
        (() => {
          const parent = workspaces.find((w) => w.id === dialog.workspaceId);
          const children = workspaces.filter((w) => w.parentId === dialog.workspaceId);
          const removeOne = async (id: string) => {
            const target = workspaces.find((w) => w.id === id);
            if (target) removeTerminalWorkspace(target.path);
            await removeWorkspace(id);
          };
          // Cascade prompt (confirmed decision): when the parent row has worktree
          // children, list the affected branches; on confirm remove the children's
          // registrations first, then the parent row. Directories on disk are untouched.
          if (parent && children.length > 0) {
            return (
              <ConfirmDialog
                danger
                confirmLabel={t("worktree.cascadeConfirm")}
                message={t("worktree.cascadeMessage", {
                  name: parent.name,
                  count: children.length,
                })}
                onConfirm={() => {
                  onClose();
                  void (async () => {
                    // Sequential (not parallel): every removeWorkspace refreshes the
                    // whole workspace list, and parallel refreshes may return out of
                    // order and write already-removed siblings back into state.
                    await children.reduce(
                      (chain, child) => chain.then(() => removeOne(child.id)),
                      Promise.resolve(),
                    );
                    await removeOne(parent.id);
                  })();
                }}
                onCancel={onClose}
              >
                <ul className="mt-2 flex flex-col gap-0.5 text-caption-1-regular text-text-secondary">
                  {children.map((child) => (
                    <li key={child.id}>{worktreeMetaOf(child)?.branch ?? child.name}</li>
                  ))}
                </ul>
              </ConfirmDialog>
            );
          }
          return (
            <ConfirmDialog
              message={t("chat.confirmRemoveWorkspace")}
              onConfirm={() => {
                onClose();
                void removeOne(dialog.workspaceId);
              }}
              onCancel={onClose}
            />
          );
        })()}
      {dialog?.kind === "archiveWorkspace" &&
        (() => {
          const parent = workspaces.find((w) => w.id === dialog.workspaceId);
          const children = workspaces.filter((w) => w.parentId === dialog.workspaceId);
          if (!parent || children.length === 0) return null;
          return (
            <ConfirmDialog
              confirmLabel={t("worktree.cascadeArchiveConfirm")}
              message={t("worktree.cascadeArchiveMessage", {
                name: parent.name,
                count: children.length,
              })}
              onConfirm={() => {
                onClose();
                for (const child of children) void setWorkspaceArchived(child.id, true);
                void setWorkspaceArchived(parent.id, true);
              }}
              onCancel={onClose}
            />
          );
        })()}
    </>
  );
}
/** Session delete confirmation: pointer-anchored popover when the delete
 *  came from a pointer click (the cursor is already there), centered modal
 *  as the keyboard/no-anchor fallback. */
function DeleteSessionConfirm({
  dialog,
  onClose,
}: {
  dialog: Extract<ChatPageDialog, { kind: "delete" }>;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const deleteSession = useChatStore((s) => s.deleteSession);
  const props = {
    danger: true,
    message: t(dialog.session.engine === "claude" && !dialog.session.remote ? "chat.confirmDeleteClaudeSession" : "chat.confirmDeleteSession"),
    onConfirm: () => {
      onClose();
      void deleteSession(dialog.session.engine, dialog.session.sessionId);
    },
    onCancel: onClose,
  };
  return dialog.anchor ? (
    <ConfirmPopover anchor={dialog.anchor} {...props} />
  ) : (
    <ConfirmDialog {...props} />
  );
}
