import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { cx } from "@thock/ui/utils/cx";
import Markdown from "../components/Markdown";
import { GLASS_BUTTON, GLASS_FIELD, GLASS_PRIMARY, GLASS_QUIET } from "./GlassDialog";

/** Markdown shown as it reads, written on request. `onSave` answers with an
 *  error to show, or nothing when it is saved. */
export function TextEditor({ text, workspacePath, label, onSave, actions, readOnly = false, plain = false, fill = false }: {
  text: string;
  workspacePath: string;
  label: string;
  onSave?: (text: string) => Promise<string | null> | string | null;
  /** Shown beside "Edit" while reading. */
  actions?: ReactNode;
  readOnly?: boolean;
  /** Not Markdown: shown as it was written. */
  plain?: boolean;
  /** As tall as the column it is in, instead of its own height. */
  fill?: boolean;
}) {
  const body = fill ? "mx-5 min-h-0 flex-1 bg-(--k-glass-hover)" : "mt-3 h-[392px]";
  const { t } = useTranslation();
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const save = async () => {
    if (draft === null || saving) return;
    setSaving(true);
    const failed = (await onSave?.(draft)) ?? null;
    setSaving(false);
    setError(failed);
    if (!failed) setDraft(null);
  };
  return (
    <>
      {draft === null ? (
        <div tabIndex={0} role="document" aria-label={label} className={cx("k-thin-scroll overflow-y-auto rounded-2xl bg-(--k-glass-selected) px-5 py-4 text-body-regular outline-none focus-visible:ring-2 focus-visible:ring-ring/60", body)}>
          {plain ? (
            <pre className="font-mono text-[12.5px] leading-5 whitespace-pre-wrap [overflow-wrap:anywhere]">{text}</pre>
          ) : (
            <Markdown text={text} workspacePath={workspacePath} />
          )}
        </div>
      ) : (
        <textarea
          autoFocus
          aria-label={label}
          value={draft}
          spellCheck={false}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) void save();
            // Esc leaves the writing, not the dialog.
            if (event.key === "Escape") {
              event.stopPropagation();
              event.nativeEvent.stopImmediatePropagation();
              setDraft(null);
              setError(null);
            }
          }}
          className={cx(GLASS_FIELD, "k-thin-scroll resize-none rounded-2xl! px-5! py-4 font-mono text-[12.5px]!", body)}
        />
      )}
      <footer className={cx("flex shrink-0 items-center justify-end gap-2", fill ? "h-14 px-5" : "mt-3 h-8")}>
        {error && <span role="alert" className="min-w-0 flex-1 truncate text-[12.5px] text-(--k-out)" title={error}>{error}</span>}
        {draft !== null ? (
          <>
            <button type="button" className={cx(GLASS_BUTTON, GLASS_QUIET)} onClick={() => { setDraft(null); setError(null); }}>
              {t("common.cancel")}
            </button>
            <button type="button" disabled={saving} className={cx(GLASS_BUTTON, GLASS_PRIMARY)} onClick={() => void save()}>
              {t("common.save")}
            </button>
          </>
        ) : (
          <>
            {!readOnly && onSave && (
              <button type="button" className={cx(GLASS_BUTTON, GLASS_QUIET)} onClick={() => setDraft(text)}>
                {t("chat.contextMap.edit")}
              </button>
            )}
            {actions}
          </>
        )}
      </footer>
    </>
  );
}
