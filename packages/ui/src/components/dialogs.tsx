import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Dialog, Heading, Modal, ModalOverlay } from "react-aria-components";
import { createPortal } from "react-dom";
import { cx } from "../utils/cx";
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
 * Shared shell for the small imperative dialogs below. Built on react-aria's
 * Modal/ModalOverlay/Dialog, which own the a11y contract outright: role +
 * aria-modal, the focus trap, Escape dismissal, outside-press dismissal
 * (`isDismissable`), and portalling to document.body.
 *
 * Kit styling: bg-dialog, radius 12, padding 20, shadow-dialog over the kit
 * overlay; enters with a 150ms fade and a 98% scale (zeroed under reduced
 * motion by the kit's duration tokens). `title`/`description`/`footer` draw
 * the standard anatomy (16/600 title, grey description, right-aligned
 * buttons: Cancel, then the specific verb); callers that lay out their own
 * content keep passing children only.
 *
 * z-110, not z-50: the portalled overlay is a document.body sibling of
 * the settings shell's z-100 page, so dialogs opened from inside settings
 * (add/edit/delete channel) must outrank it to stay visible.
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
}: {
  children?: ReactNode;
  onClose: () => void;
  /** Panel sizing override, merged over the `size` width. */
  className?: string;
  /** Accessible title for the dialog (or pass `title`, or render a Heading slot="title"). */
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
}) {
  return (
    <ModalOverlay
      isOpen
      // `isDismissable` belongs on the overlay: react-aria's `useOverlay`
      // defaults it to false and `useModalOverlay` only reads it from the
      // ModalOverlay — on the inner Modal it is silently ignored (the library
      // warns in dev), which left outside-press dismissal dead for every
      // dialog built on this shell.
      isDismissable
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      className="fixed inset-0 z-110 flex items-center justify-center bg-[var(--k-overlay)] transition-opacity duration-(--k-dur-base) ease-(--k-ease) starting:opacity-0"
    >
      <Modal
        className={cx(
          "max-w-[calc(100vw-32px)] rounded-xl border border-line-subtle bg-dialog p-5 text-fg-1 shadow-dialog outline-none transition-[opacity,scale] duration-(--k-dur-base) ease-(--k-ease) starting:scale-98 starting:opacity-0",
          MODAL_WIDTH[size],
          className,
        )}
      >
        <Dialog aria-label={label} className={cx("outline-none", dialogClassName)}>
          {(title != null || description != null) && (
            <div className="mb-4 flex flex-col gap-1">
              {title != null && (
                <Heading slot="title" className="text-headline text-fg-1">
                  {title}
                </Heading>
              )}
              {description != null && <div className="text-ui text-fg-2">{description}</div>}
            </div>
          )}
          {children}
          {footer != null && <div className="mt-5 flex justify-end gap-2">{footer}</div>}
        </Dialog>
      </Modal>
    </ModalOverlay>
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
    <ModalShell onClose={onCancel}>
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
  children,
  initialFocus = "confirm",
}: ConfirmDialogProps) {
  const { t } = useTranslation();
  return (
    <ModalShell onClose={onCancel}>
      <p className="text-ui text-fg-1">{message}</p>
      {children}
      <div className="mt-5 flex justify-end gap-2">
        <Button variant="secondary" size="lg" onClick={onCancel}>
          {t("common.cancel")}
        </Button>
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

/** Pointer-anchored ConfirmDialog variant for destructive row actions
 * (session delete): the confirmation surfaces next to the cursor instead of
 * at screen center, so the mouse barely travels. Non-modal — no backdrop;
 * positioning and dismissal (Escape, outside press, blur/resize) mirror the
 * ContextMenu contract. */
export function ConfirmPopover({ message, danger = false, anchor, onConfirm, onCancel }: ConfirmPopoverProps) {
  const { t } = useTranslation();
  const popoverRef = useRef<HTMLDialogElement>(null);
  const [pos, setPos] = useState(anchor);
  // Latest-handler ref so the global dismissal listeners below subscribe
  // once yet always invoke the current onCancel.
  const onCancelRef = useRef(onCancel);
  useLayoutEffect(() => {
    onCancelRef.current = onCancel;
  });

  // Clamp into the viewport once the popover's real size is known; the small
  // offset keeps the cursor from covering the panel edge.
  useLayoutEffect(() => {
    const el = popoverRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const x = Math.max(8, Math.min(anchor.x + 4, window.innerWidth - rect.width - 8));
    const y = Math.max(8, Math.min(anchor.y + 8, window.innerHeight - rect.height - 8));
    setPos({ x, y });
  }, [anchor]);

  useLayoutEffect(() => {
    const close = () => onCancelRef.current();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        close();
      }
    };
    const onPointerDown = (e: PointerEvent) => {
      if (!popoverRef.current?.contains(e.target as Node)) close();
    };
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("blur", close);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("blur", close);
      window.removeEventListener("resize", close);
    };
  }, []);

  return createPortal(
    <dialog
      open
      ref={popoverRef}
      role="alertdialog"
      aria-label={message}
      className="fixed z-120 m-0 w-72 rounded-lg border border-line-subtle bg-popover p-3 text-fg-1 shadow-popover"
      style={{ left: pos.x, top: pos.y }}
      onContextMenu={(e) => e.preventDefault()}
    >
      <p className="text-ui text-fg-1">{message}</p>
      <div className="mt-3 flex justify-end gap-2">
        <Button variant="secondary" onClick={onCancel}>
          {t("common.cancel")}
        </Button>
        {/* Same focus contract as the modal: Enter confirms. */}
        <Button variant="primary" className={danger ? DANGER_SOLID : undefined} autoFocus onClick={onConfirm}>
          {t("common.confirm")}
        </Button>
      </div>
    </dialog>,
    document.body,
  );
}
