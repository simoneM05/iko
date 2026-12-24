import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ipc, type ContextTarget } from "@thock/ipc";
import { cx } from "@thock/ui/utils/cx";
import { GLASS_BUTTON, GLASS_PRIMARY, GlassDialog } from "./GlassDialog";
import { TextEditor } from "./TextEditor";

/** "Start light": the conversation in a page, to read and correct, then a new
 *  chat that opens with it. The old chat is not touched. */
export function FreshStartDialog({ target, onStart, onClose }: {
  target: ContextTarget;
  onStart: (summary: string) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [summary, setSummary] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const request = useRef<string | null>(null);
  const { workspacePath, sessionId, model, providerId } = target;
  const write = useCallback(() => {
    const id = crypto.randomUUID();
    request.current = id;
    setError(null);
    ipc.contextSummary({ workspacePath, sessionId, model, providerId }, id).then(
      (text) => request.current === id && setSummary(text),
      (reason) => request.current === id && setError(String(reason)),
    ).finally(() => {
      if (request.current === id) request.current = "";
    });
  }, [workspacePath, sessionId, model, providerId]);
  useEffect(() => {
    write();
    return () => {
      // Closed while it writes: the run stops with the dialog.
      const id = request.current;
      request.current = null;
      if (id) void ipc.contextSummaryCancel(id).catch(() => {});
    };
  }, [write]);

  return (
    <GlassDialog title={t("chat.freshStart.title")} onClose={onClose}>
      {summary === null ? (
        <div role={error ? "alert" : "status"} className="mt-3 flex h-[436px] flex-col items-center justify-center gap-4 px-16 text-center text-[13.5px] leading-5 text-muted-foreground">
          <span className={error ? undefined : "animate-pulse motion-reduce:animate-none"}>{error ?? t("chat.freshStart.writing")}</span>
          {error && (
            <button type="button" className={cx(GLASS_BUTTON, GLASS_PRIMARY)} onClick={write}>{t("chat.contextMap.retry")}</button>
          )}
        </div>
      ) : (
        <TextEditor
          text={summary}
          workspacePath={workspacePath}
          label={t("chat.freshStart.summary")}
          onSave={(text) => {
            setSummary(text);
            return null;
          }}
          actions={
            <button
              type="button"
              disabled={!summary.trim()}
              className={cx(GLASS_BUTTON, GLASS_PRIMARY)}
              onClick={() => {
                onStart(summary);
                onClose();
              }}
            >
              {t("chat.freshStart.open")}
            </button>
          }
        />
      )}
    </GlassDialog>
  );
}
