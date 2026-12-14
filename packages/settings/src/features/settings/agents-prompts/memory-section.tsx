import { useEffect, useState } from "react";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import Download from "lucide-react/dist/esm/icons/download";
import Pencil from "lucide-react/dist/esm/icons/pencil";
import Trash2 from "lucide-react/dist/esm/icons/trash-2";
import { Button } from "@thock/ui/components/base/buttons/button";
import { TextArea } from "@thock/ui/components/base/input/textarea";
import { Switch } from "@thock/ui/components/base/switch/switch";
import { ConfirmDialog } from "@thock/ui/components/dialogs";
import { cx } from "@thock/ui/utils/cx";
import {
  exportMemoryLedger,
  memoryErrorMessage,
  useMemoryReview,
  useMemoryStore,
} from "@thock/agents/features/bots/memory";
import {
  ipc,
  type BotConfig,
  type MemoryEntry,
  type MemoryLedger,
  type MemoryReviewOutcome,
  type PendingMemoryWrite,
} from "@thock/ipc";
import { UsageBar } from "./usage-bar";

const ICON_BUTTON =
  "flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-lg text-foreground-icon-secondary transition-colors hover:bg-background-secondary-hover hover:text-foreground-icon-primary";

function EntryRow({
  entry,
  onSave,
  onDelete,
}: {
  entry: MemoryEntry;
  /** true = persisted; false = rejected by the gate (the parent already shows
   *  the error), stay in edit mode. */
  onSave: (content: string) => Promise<boolean>;
  /** Only requests deletion (opens the confirm dialog); the parent persists it
   *  after confirmation. */
  onDelete: () => void;
}) {
  const { t } = useTranslation();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(entry.content);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!editing) setDraft(entry.content);
  }, [entry.content, editing]);

  if (editing) {
    return (
      <div className="flex flex-col gap-2 px-3.5 py-3">
        <TextArea
          value={draft}
          onChange={setDraft}
          rows={3}
          aria-label={t("settings.memoryEdit")}
          maxLength={10_000}
        />
        <div className="flex items-center gap-2">
          <Button
            size="small"
            disabled={busy || draft.trim().length === 0}
            onClick={() => {
              setBusy(true);
              void onSave(draft)
                // On save failure stay in edit mode: the draft is still in the input, so
                // the user can tweak it and retry.
                .then((saved) => {
                  if (saved) setEditing(false);
                })
                .finally(() => setBusy(false));
            }}
          >
            {t("settings.memorySave")}
          </Button>
          <Button size="small" variant="secondary" onClick={() => setEditing(false)}>
            {t("settings.memoryCancel")}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="group flex items-start gap-3 border-b border-separator-border px-3.5 py-2.5 last:border-b-0">
      <div className="min-w-0 flex-1">
        <p className="whitespace-pre-wrap break-words text-body-2-regular text-text-primary">
          {entry.content}
        </p>
        <p className="mt-1 text-caption-1-regular text-text-quaternary">
          {entry.source === "agent"
            ? t("settings.memorySourceAgent")
            : entry.source === "review"
              ? t("settings.memorySourceReview")
              : t("settings.memorySourceUser")}
          {" · "}
          {new Date(entry.createdAt).toLocaleDateString()}
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-1 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
        <button
          type="button"
          aria-label={t("settings.memoryEdit")}
          title={t("settings.memoryEdit")}
          onClick={() => setEditing(true)}
          className={ICON_BUTTON}
        >
          <Pencil className="size-4" aria-hidden />
        </button>
        <button
          type="button"
          aria-label={t("settings.memoryDelete")}
          title={t("settings.memoryDelete")}
          onClick={onDelete}
          className={ICON_BUTTON}
        >
          <Trash2 className="size-4" aria-hidden />
        </button>
      </div>
    </div>
  );
}

function LedgerCard({
  title,
  desc,
  ledger,
  filename,
  onAdd,
  onSave,
  onDelete,
  onClear,
}: {
  title: string;
  desc: string;
  ledger: MemoryLedger;
  filename: string;
  onAdd: (content: string) => Promise<boolean>;
  onSave: (id: string, content: string) => Promise<boolean>;
  onDelete: (id: string) => Promise<boolean>;
  onClear: () => Promise<boolean>;
}) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<MemoryEntry | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const add = () => {
    if (!draft.trim()) return;
    setBusy(true);
    void onAdd(draft)
      // On failure (over limit / scan / empty) keep the input, so the user can
      // tweak it and retry.
      .then((added) => {
        if (added) setDraft("");
      })
      .finally(() => setBusy(false));
  };

  return (
    <div className="rounded-2xl border border-separator-border bg-background-secondary-default">
      <div className="flex flex-col gap-3 border-b border-separator-border px-3.5 py-3">
        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1">
            <p className="text-body-regular text-text-primary">{title}</p>
            <p className="text-caption-1-regular text-text-tertiary">{desc}</p>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              aria-label={t("settings.memoryExport")}
              title={t("settings.memoryExport")}
              onClick={() => {
                void exportMemoryLedger(title, filename, ledger.entries)
                  .then((result) => {
                    if (result !== "cancelled") setNotice(t("settings.memoryExported"));
                  })
                  .catch((error: unknown) => setNotice(memoryErrorMessage(error)));
              }}
              className={ICON_BUTTON}
            >
              <Download className="size-4" aria-hidden />
            </button>
            <button
              type="button"
              aria-label={t("settings.memoryClear")}
              title={t("settings.memoryClear")}
              disabled={ledger.entries.length === 0}
              onClick={() => setConfirming(true)}
              className={cx(ICON_BUTTON, "disabled:cursor-not-allowed disabled:opacity-40")}
            >
              <Trash2 className="size-4" aria-hidden />
            </button>
          </div>
        </div>
        <UsageBar
          label={t("settings.memoryUsageLabel")}
          used={ledger.used}
          limit={ledger.limit}
        />
      </div>

      {ledger.entries.length === 0 ? (
        <p className="px-3.5 py-4 text-body-2-regular text-text-tertiary">
          {t("settings.memoryEmpty")}
        </p>
      ) : (
        ledger.entries.map((entry) => (
          <EntryRow
            key={entry.id}
            entry={entry}
            onSave={(content) => onSave(entry.id, content)}
            onDelete={() => setPendingDelete(entry)}
          />
        ))
      )}

      <div className="flex flex-col gap-2 border-t border-separator-border px-3.5 py-3">
        <TextArea
          value={draft}
          onChange={setDraft}
          rows={2}
          maxLength={10_000}
          placeholder={t("settings.memoryAddPlaceholder")}
          aria-label={t("settings.memoryAddPlaceholder")}
        />
        <div className="flex items-center gap-2">
          <Button
            size="small"
            variant="secondary"
            disabled={busy || draft.trim().length === 0}
            onClick={add}
          >
            {t("settings.memoryAdd")}
          </Button>
          {notice && (
            <span role="status" className="min-w-0 flex-1 truncate text-caption-1-regular text-text-tertiary">
              {notice}
            </span>
          )}
        </div>
      </div>

      {confirming && (
        <ConfirmDialog
          danger
          message={t("settings.memoryClearConfirm", { title })}
          onConfirm={() => {
            setConfirming(false);
            void onClear();
          }}
          onCancel={() => setConfirming(false)}
        />
      )}
      {pendingDelete && (
        <ConfirmDialog
          danger
          message={t("settings.memoryDeleteConfirm")}
          onConfirm={() => {
            const entry = pendingDelete;
            setPendingDelete(null);
            void onDelete(entry.id);
          }}
          onCancel={() => setPendingDelete(null)}
        />
      )}
    </div>
  );
}

const OP_LABEL: Record<PendingMemoryWrite["op"], string> = {
  add: "settings.memoryPendingOpAdd",
  replace: "settings.memoryPendingOpReplace",
  remove: "settings.memoryPendingOpRemove",
};

/** In-place note for the review result: a skip/failure always states the
 *  reason, so it never looks like "nothing written means nothing to write". */
function reviewSummary(outcome: MemoryReviewOutcome, t: TFunction): string {
  const failure = () =>
    outcome.failed > 0
      ? t("settings.memoryReviewFailedCount", { failed: outcome.failed })
      : null;
  switch (outcome.status) {
    case "applied":
      return [
        t("settings.memoryReviewApplied", { applied: outcome.applied }),
        outcome.staged > 0
          ? t("settings.memoryReviewStaged", { staged: outcome.staged })
          : null,
        failure(),
      ]
        .filter(Boolean)
        .join(", ");
    case "staged":
      return [
        t("settings.memoryReviewStaged", { staged: outcome.staged }),
        failure(),
      ]
        .filter(Boolean)
        .join(", ");
    case "empty":
      return t("settings.memoryReviewEmpty");
    case "skipped":
      if (outcome.message === "no_channel") return t("settings.memoryReviewNoChannel");
      if (outcome.message === "busy") return t("settings.memoryReviewBusy");
      if (outcome.message === "disabled") return t("settings.memoryReviewDisabled");
      return t("settings.memoryReviewSkipped", {
        message: outcome.message ?? "",
      });
    default:
      return t("settings.memoryReviewFailed", {
        message: outcome.message ?? "",
      });
  }
}

/** Approval queue: entries the model wants to write that are not persisted
 *  yet. replace/remove show the original text as staged,
 *  so the user sees "what changes / what goes" before deciding. Approval
 *  failures (over limit / original changed) are reported in place by the
 *  parent, and the entry stays in the queue. */
function PendingCard({
  pending,
  onApprove,
  onReject,
  onApproveAll,
  onRejectAll,
}: {
  pending: PendingMemoryWrite[];
  onApprove: (id: string) => void;
  onReject: (id: string) => void;
  onApproveAll: () => void;
  onRejectAll: () => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="rounded-2xl border border-separator-border bg-background-secondary-default">
      <div className="flex items-center gap-3 border-b border-separator-border px-3.5 py-3">
        <div className="min-w-0 flex-1">
          <p className="text-body-regular text-text-primary">
            {t("settings.memoryPendingTitle", { count: pending.length })}
          </p>
          <p className="text-caption-1-regular text-text-tertiary">
            {t("settings.memoryPendingHint")}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Button size="small" variant="secondary" onClick={onRejectAll}>
            {t("settings.memoryPendingRejectAll")}
          </Button>
          <Button size="small" onClick={onApproveAll}>
            {t("settings.memoryPendingApproveAll")}
          </Button>
        </div>
      </div>
      {pending.map((item) => (
        <div
          key={item.id}
          className="flex flex-col gap-2 border-b border-separator-border px-3.5 py-3 last:border-b-0"
        >
          <div className="flex items-center gap-2">
            <span className="shrink-0 rounded-md bg-background-tertiary-default px-1.5 py-0.5 text-caption-1-regular text-text-secondary">
              {t(OP_LABEL[item.op])}
            </span>
            <span className="shrink-0 text-caption-1-regular text-text-tertiary">
              {item.target === "user"
                ? t("settings.memoryPendingTargetUser")
                : t("settings.memoryPendingTargetMemory")}
            </span>
            <span className="min-w-0 flex-1 truncate text-caption-1-regular text-text-quaternary">
              {item.origin === "review"
                ? t("settings.memorySourceReview")
                : t("settings.memorySourceAgent")}
            </span>
          </div>
          {item.op !== "add" && item.targetSnapshot && (
            <p className="whitespace-pre-wrap break-words text-body-2-regular text-text-tertiary">
              <span className="line-through">{item.targetSnapshot}</span>
            </p>
          )}
          {item.content && (
            <p className="whitespace-pre-wrap break-words text-body-2-regular text-text-primary">
              {item.content}
            </p>
          )}
          <div className="flex items-center gap-2">
            <Button size="small" onClick={() => onApprove(item.id)}>
              {t("settings.memoryPendingApprove")}
            </Button>
            <Button size="small" variant="secondary" onClick={() => onReject(item.id)}>
              {t("settings.memoryPendingReject")}
            </Button>
          </div>
        </div>
      ))}
    </div>
  );
}

/**
 * Memory tab: view and manually add/edit/delete the two ledgers (this bot's
 * MEMORY, the global USER),
 * plus three switches (enable memory / writes need approval / background
 * review when a session ends). The write path and
 * approval gate live in the backend (memory/mcp.rs, memory/pending.rs); the
 * panel only shows and approves;
 * reviews are triggered by features/bots/memory-review.ts and their result
 * is explained here in place.
 */
export function MemorySection({
  bot,
  engines,
  onChange,
}: {
  bot: BotConfig;
  /** Engine capabilities come from `list_engines`: only engines that support
   *  MCP can mount the memory tools. */
  engines: { id: string; supportsMemory?: boolean }[];
  onChange: (patch: { memory?: BotConfig["memory"] }) => void;
}) {
  const { t } = useTranslation();
  const refresh = useMemoryStore((s) => s.refresh);
  const view = useMemoryStore((s) => (s.botId === bot.id ? s.view : null));
  const loading = useMemoryStore((s) => (s.botId === bot.id ? s.loading : false));
  const loadError = useMemoryStore((s) => (s.botId === bot.id ? s.error : null));
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => {
    void refresh(bot.id);
  }, [bot.id, refresh]);

  /** Run one write and refresh the ledgers; true = success, false = rejected
   *  by the gate (the error is already shown in place). */
  const run = (action: () => Promise<unknown>): Promise<boolean> => {
    setActionError(null);
    return action()
      .then(() => refresh(bot.id))
      .then(() => true)
      .catch((error: unknown) => {
        setActionError(memoryErrorMessage(error));
        return false;
      });
  };

  const lastReview = useMemoryReview(bot.id);

  /** Approve/reject several at once: run them one by one and refresh once at
   *  the end; a failure is reported as usual
   *  and the rest continue (one stale entry should not block the approvable
   *  ones after it). */
  const runAll = (action: (id: string) => Promise<unknown>) => {
    const ids = view?.pending.map((item) => item.id) ?? [];
    setActionError(null);
    void (async () => {
      let firstError: string | null = null;
      // Sequential on purpose: approvals write the bot's shared memory ledger,
      // so concurrency could interleave writes; a failed item must not block
      // the rest, hence catch-and-continue instead of Promise.all.
      for (const id of ids) {
        try {
          // oxlint-disable-next-line react-doctor/async-await-in-loop -- deliberate ordered ledger writes
          await action(id);
        } catch (error) {
          firstError ??= memoryErrorMessage(error);
        }
      }
      await refresh(bot.id);
      if (firstError) setActionError(firstError);
    })();
  };

  const memoryLimit = bot.memory.memoryCharLimit;
  // `engines` is empty until list_engines returns: for those few seconds do
  // not conclude "no engine supports it"
  // (that would call still-loading unsupported); decide once the list arrives.
  const enginesLoaded = engines.length > 0;
  const anyToolEngine = engines.some((engine) => engine.supportsMemory);

  return (
    <div className="flex flex-col gap-4">
      <div>
        <p className="text-body-medium text-text-primary">{t("settings.botTabMemory")}</p>
        <p className="mt-1 text-body-2-regular text-text-secondary">
          {t("settings.botMemoryDesc")}
        </p>
      </div>

      <div className="rounded-2xl border border-separator-border bg-background-secondary-default">
        {[
          {
            id: "enable",
            label: t("settings.memoryEnable"),
            hint: t("settings.memoryEnableHint"),
            selected: bot.memory.enabled,
            // Approval and review both depend on memory: with memory off they have
            // nothing to act on.
            disabled: false,
            onChange: (enabled: boolean) =>
              onChange({ memory: { ...bot.memory, enabled } }),
          },
          {
            id: "approval",
            label: t("settings.memoryApproval"),
            hint: t("settings.memoryApprovalHint"),
            selected: bot.memory.writeApproval,
            disabled: !bot.memory.enabled,
            onChange: (writeApproval: boolean) =>
              onChange({ memory: { ...bot.memory, writeApproval } }),
          },
          {
            id: "review",
            label: t("settings.memoryReview"),
            hint: t("settings.memoryReviewHint"),
            selected: bot.memory.reviewEnabled,
            disabled: !bot.memory.enabled,
            onChange: (reviewEnabled: boolean) =>
              onChange({ memory: { ...bot.memory, reviewEnabled } }),
          },
        ].map((row) => (
          <div
            key={row.id}
            className="flex items-center gap-3 border-b border-separator-border px-3.5 py-3 last:border-b-0"
          >
            <div className="min-w-0 flex-1">
              <p className="text-body-regular text-text-primary">{row.label}</p>
              <p className="text-caption-1-regular text-text-tertiary">{row.hint}</p>
            </div>
            <Switch
              size="sm"
              isSelected={row.selected}
              isDisabled={row.disabled}
              onChange={row.onChange}
              aria-label={row.label}
            />
          </div>
        ))}
      </div>

      {lastReview && (
        <p
          role="status"
          className={cx(
            "text-caption-1-regular",
            lastReview.status === "failed"
              ? "text-text-error-primary"
              : "text-text-tertiary",
          )}
        >
          {reviewSummary(lastReview, t)}
        </p>
      )}

      {view && view.pending.length > 0 && (
        <PendingCard
          pending={view.pending}
          onApprove={(id) => void run(() => ipc.memoryPendingApprove(id))}
          onReject={(id) => void run(() => ipc.memoryPendingReject(id))}
          onApproveAll={() => runAll((id) => ipc.memoryPendingApprove(id))}
          onRejectAll={() => runAll((id) => ipc.memoryPendingReject(id))}
        />
      )}

      {enginesLoaded && (
        <p className="text-caption-1-regular text-text-tertiary">
          {anyToolEngine ? t("settings.memoryEngineHint") : t("settings.memoryEngineHintNone")}
        </p>
      )}

      {actionError && (
        <p role="alert" className="text-body-2-regular text-text-error-primary">
          {actionError}
        </p>
      )}

      {loading && !view ? (
        <p className="text-body-2-regular text-text-tertiary">{t("common.loading")}</p>
      ) : loadError && !view ? (
        <p role="alert" className="text-body-2-regular text-text-error-primary">
          {loadError}
        </p>
      ) : (
        <>
          {view?.memory && (
            <LedgerCard
              title={t("settings.memoryBookTitle")}
              desc={t("settings.memoryBookDesc", { limit: memoryLimit.toLocaleString() })}
              ledger={view.memory}
              filename="MEMORY.md"
              onAdd={(content) => run(() => ipc.memoryAdd({ botId: bot.id, target: "memory", content }))}
              onSave={(id, content) => run(() => ipc.memoryUpdate(id, content))}
              onDelete={(id) => run(() => ipc.memoryRemove(id))}
              onClear={() => run(() => ipc.memoryClear({ botId: bot.id, target: "memory" }))}
            />
          )}
          {view && (
            <LedgerCard
              title={t("settings.memoryUserTitle")}
              desc={t("settings.memoryUserDesc")}
              ledger={view.user}
              filename="USER.md"
              onAdd={(content) => run(() => ipc.memoryAdd({ botId: null, target: "user", content }))}
              onSave={(id, content) => run(() => ipc.memoryUpdate(id, content))}
              onDelete={(id) => run(() => ipc.memoryRemove(id))}
              onClear={() => run(() => ipc.memoryClear({ botId: null, target: "user" }))}
            />
          )}
        </>
      )}
    </div>
  );
}
