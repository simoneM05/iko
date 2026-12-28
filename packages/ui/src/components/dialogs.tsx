import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "../shadcn/dialog";
import { Popover, PopoverAnchor, PopoverContent } from "../shadcn/popover";
import { cn } from "../shadcn/utils";
import { Button } from "../kit/primitives";
import { Input } from "./base/input/input";

/** Solid red confirm for destructive actions, layered over the primary
 *  variant (`!` so it wins over the primary background in any CSS order). */
export const DANGER_SOLID = "bg-error! hover:bg-error! hover:brightness-110";

export type ModalSize = "sm" | "md" | "lg";

/** One shell, three widths (docs/ricerca/design/pannelli-palette-dialoghi.md
 *  §3.5): sm confirmations, md short forms, lg rich choices. */
const MODAL_WIDTH: Record<ModalSize, string> = {
  sm: "w-[400px]",
  md: "w-[480px]",
  lg: "w-[560px]",
};

/**
 * Every dialog of the app, on the shadcn/ui dialog: focus trap, Escape and
 * outside press close it, and it stacks above the settings page (dialog.tsx).
 * `title`/`description`/`footer` draw the standard anatomy (footer: Cancel,
 * then the specific verb); callers with their own layout pass children and a
 * `label`.
 */
export function ModalShell({
  children,
  onClose,
  className,
  label,
  dialogClassName,
  size = "sm",
  title,
  description,
  footer,
  onOpenAutoFocus,
}: {
  children?: ReactNode;
  onClose: () => void;
  /** Panel sizing override, merged over the `size` width. */
  className?: string;
  /** Accessible title for the dialog (or pass `title`). */
  label?: string;
  /** Inner Dialog layout override; needed when className makes the Modal a
   * bounded flex column so children can scroll instead of being clipped. */
  dialogClassName?: string;
  /** sm 400 (confirmations, default) · md 480 (forms) · lg 560 (rich choices). */
  size?: ModalSize;
  /** Visible heading; also names the dialog when `label` is absent. */
  title?: ReactNode;
  /** Grey line under the title. */
  description?: ReactNode;
  /** Buttons row, right-aligned: Cancel first, then the specific verb. */
  footer?: ReactNode;
  /** By default the first control takes the focus, or one that asked for it. */
  onOpenAutoFocus?: (event: Event) => void;
}) {
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        showCloseButton={false}
        aria-describedby={undefined}
        onOpenAutoFocus={onOpenAutoFocus}
        className={cn("block max-w-[calc(100vw-32px)] p-5 sm:max-w-[calc(100vw-32px)]", MODAL_WIDTH[size], className)}
      >
        <div className={dialogClassName}>
          {title == null && <DialogTitle className="sr-only">{label}</DialogTitle>}
          {(title != null || description != null) && (
            <DialogHeader className="mb-4 gap-1 text-left">
              {title != null && <DialogTitle>{title}</DialogTitle>}
              {description != null && (
                <DialogDescription asChild>
                  <div>{description}</div>
                </DialogDescription>
              )}
            </DialogHeader>
          )}
          {children}
          {footer != null && <div className="mt-5 flex justify-end gap-2">{footer}</div>}
        </div>
      </DialogContent>
    </Dialog>
  );
}

interface PromptDialogProps {
  title: string;
  initial?: string;
  /** Helper text under the field. */
  hint?: string;
  placeholder?: string;
  /** Allow submitting the empty string (e.g. clearing an alias). */
  allowEmpty?: boolean;
  onSubmit: (value: string) => void;
  onCancel: () => void;
}

/** Single-field name prompt (new folder / rename). window.prompt is not
 * reliable inside Tauri's WKWebView, so this is a real modal. */
export function PromptDialog({
  title,
  initial = "",
  hint,
  placeholder,
  allowEmpty = false,
  onSubmit,
  onCancel,
}: PromptDialogProps) {
  const { t } = useTranslation();
  const [value, setValue] = useState(initial);
  const inputRef = useRef<HTMLInputElement>(null);

  // The field (not the first button) takes the initial focus, selected so a
  // rename can be typed over directly.
  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, []);

  const trimmed = value.trim();

  return (
    <ModalShell onClose={onCancel} label={title}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (trimmed || allowEmpty) onSubmit(trimmed);
        }}
        className="flex flex-col gap-3"
      >
        <Input
          ref={inputRef}
          label={title}
          hint={hint}
          placeholder={placeholder}
          value={value}
          onChange={setValue}
          size="small"
        />
        <div className="mt-2 flex justify-end gap-2">
          <Button variant="secondary" size="lg" onClick={onCancel}>
            {t("common.cancel")}
          </Button>
          <Button type="submit" variant="primary" size="lg" disabled={!allowEmpty && !trimmed}>
            {t("common.confirm")}
          </Button>
        </div>
      </form>
    </ModalShell>
  );
}

interface ConfirmDialogProps {
  message: string;
  danger?: boolean;
  /** Override for the confirm button's label when the action needs to be
   *  spelled out (e.g. "Archive too"). */
  confirmLabel?: string;
  onConfirm: () => void;
  onCancel: () => void;
  /** A second way to go on, between Cancel and the confirm button. */
  alternative?: { label: string; onSelect: () => void };
  /** Extra body content (e.g. the file list of the switch confirmation). */
  children?: ReactNode;
  /** "confirm" (default): Enter confirms. "none": no button takes focus, for
   *  prompts that can open while the user is typing elsewhere (a stray Enter
   *  must not answer them). */
  initialFocus?: "confirm" | "none";
}

export function ConfirmDialog({
  message,
  danger = false,
  confirmLabel,
  onConfirm,
  onCancel,
  alternative,
  children,
  initialFocus = "confirm",
}: ConfirmDialogProps) {
  const { t } = useTranslation();
  return (
    <ModalShell
      onClose={onCancel}
      label={message}
      onOpenAutoFocus={(e) => {
        if (initialFocus === "confirm") return;
        e.preventDefault();
        (e.target as HTMLElement).focus();
      }}
    >
      <p className="text-ui text-fg-1">{message}</p>
      {children}
      <div className="mt-5 flex flex-wrap justify-end gap-2">
        <Button variant="secondary" size="lg" onClick={onCancel}>
          {t("common.cancel")}
        </Button>
        {alternative && (
          <Button variant="secondary" size="lg" onClick={alternative.onSelect}>
            {alternative.label}
          </Button>
        )}
        {/* The confirm button takes the dialog's initial focus so Enter
         *  confirms instead of cancelling. */}
        <Button
          variant="primary"
          size="lg"
          className={danger ? DANGER_SOLID : undefined}
          autoFocus={initialFocus === "confirm"}
          onClick={onConfirm}
        >
          {confirmLabel ?? t("common.confirm")}
        </Button>
      </div>
    </ModalShell>
  );
}
interface ConfirmPopoverProps extends ConfirmDialogProps {
  /** Pointer position the popover opens next to. */
  anchor: { x: number; y: number };
}

/** ConfirmDialog next to the pointer, for destructive row actions (deleting a
 *  session): the mouse barely travels. A shadcn/ui popover, so no backdrop. */
export function ConfirmPopover({ message, danger = false, anchor, onConfirm, onCancel }: ConfirmPopoverProps) {
  const { t } = useTranslation();
  const onCancelRef = useRef(onCancel);
  useEffect(() => {
    onCancelRef.current = onCancel;
  });
  // The pointer position means nothing once the window changed or lost focus.
  useEffect(() => {
    const close = () => onCancelRef.current();
    window.addEventListener("blur", close);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("blur", close);
      window.removeEventListener("resize", close);
    };
  }, []);

  return (
    <Popover open onOpenChange={(open) => !open && onCancel()}>
      <PopoverAnchor asChild>
        <span aria-hidden className="pointer-events-none fixed size-0" style={{ left: anchor.x, top: anchor.y }} />
      </PopoverAnchor>
      <PopoverContent
        role="alertdialog"
        aria-label={message}
        align="start"
        sideOffset={8}
        collisionPadding={8}
        className="p-3"
        onContextMenu={(e) => e.preventDefault()}
      >
        <p className="text-sm">{message}</p>
        <div className="mt-3 flex justify-end gap-2">
          <Button variant="secondary" onClick={onCancel}>
            {t("common.cancel")}
          </Button>
          {/* Same focus contract as the modal: Enter confirms. */}
          <Button variant="primary" className={danger ? DANGER_SOLID : undefined} autoFocus onClick={onConfirm}>
            {t("common.confirm")}
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
