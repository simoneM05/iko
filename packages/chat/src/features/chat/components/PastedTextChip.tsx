import { useState } from "react";
import { useTranslation } from "react-i18next";
import FileText from "lucide-react/dist/esm/icons/file-text";
import { PlainButton } from "@thock/ui/components/base/buttons/plain-button";
import { cx } from "@thock/ui/utils/cx";
import { GlassDialog } from "../context-map/GlassDialog";
import { TextEditor } from "../context-map/TextEditor";
import { lineCount, type PastedText } from "../pasted-text";

/** A long paste as a chip with its length: a click reads it, and in the
 *  composer changes it. */
export function PastedTextChip({ pasted, workspacePath, onChange, onRemove, className }: {
  pasted: PastedText;
  workspacePath: string;
  /** Absent once sent. An emptied text is removed. */
  onChange?: (text: string) => void;
  onRemove?: () => void;
  className?: string;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const name = t(pasted.summary ? "chat.freshStart.summary" : "chat.pastedText");
  const lines = t("chat.pastedLines", { count: lineCount(pasted.text) });
  return (
    <span data-pasted-text className={cx("inline-flex items-center rounded-full bg-background-tertiary-default text-caption-1-medium text-text-secondary", className)}>
      <PlainButton
        aria-label={`${name}, ${lines}`}
        onClick={() => setOpen(true)}
        className={cx("inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-l-full pl-2.5 hover:text-text-primary", !onRemove && "rounded-r-full pr-2.5")}
      >
        <FileText className="size-3.5 shrink-0" aria-hidden />
        {name}
        <span className="text-text-tertiary tabular-nums">{lines}</span>
      </PlainButton>
      {onRemove && (
        <PlainButton aria-label={t("common.close")} onClick={onRemove} className="cursor-pointer rounded-r-full py-0.5 pr-2 pl-1 hover:text-text-primary">
          ×
        </PlainButton>
      )}
      {open && (
        <GlassDialog title={name} detail={lines} onClose={() => setOpen(false)}>
          <TextEditor
            text={pasted.text}
            workspacePath={workspacePath}
            label={name}
            plain={!pasted.summary}
            onSave={onChange && ((text) => {
              onChange(text);
              if (!text.trim()) setOpen(false);
              return null;
            })}
          />
        </GlassDialog>
      )}
    </span>
  );
}
