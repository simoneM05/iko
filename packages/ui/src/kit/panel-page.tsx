import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../shadcn/dialog";
import { IconButton, kx } from "./primitives";

/** A page in the panel on the left (Tasks, Issues, Skills, MCP): its title,
 *  its commands and the way back to the chats, then what it holds. The page
 *  scrolls its own lists: the head stays. */
export function PanelPage(props: {
  title: ReactNode;
  /** Beside the title, before the space. */
  lead?: ReactNode;
  /** On the right, before the X. */
  actions?: ReactNode;
  onClose: () => void;
  className?: string;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <section className="flex h-full min-h-0 min-w-0 flex-col px-3 pt-3.5 md:px-6 md:pt-5">
      <header className="flex min-h-8 shrink-0 flex-wrap items-center gap-x-3 gap-y-2">
        <h1 className="truncate text-[20px] leading-7 font-semibold tracking-[-0.02em] text-fg-1">{props.title}</h1>
        {props.lead}
        <div className="ml-auto flex min-w-0 items-center gap-2">
          {props.actions}
          <IconButton icon="close" size="sm" label={t("shell.backToChats")} onClick={props.onClose} />
        </div>
      </header>
      <div className={kx("flex min-h-0 flex-1 flex-col", props.className)}>{props.children}</div>
    </section>
  );
}

/**
 * The dialog of an issue and of a task, in two parts: on the left a sheet to
 * read and write in, on the right its one main button and what is known of it.
 * `corner` sits by the X.
 */
export function TwoPartDialog(props: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Esc alone, before it closes: prevent it to leave an edit inside first. */
  onEscapeKeyDown?: (event: KeyboardEvent) => void;
  /** Its name for screen readers: the visible title is a field of `left`. */
  label: string;
  size: "issue" | "task";
  corner?: ReactNode;
  left: ReactNode;
  right: ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent
        showCloseButton={false}
        onEscapeKeyDown={props.onEscapeKeyDown}
        overlayClassName="bg-black/70 p-4"
        className={kx(
          "flex max-h-full flex-col gap-0 overflow-y-auto rounded-[22px] border-0 bg-panel-dialog p-1.5 md:flex-row md:overflow-hidden",
          props.size === "issue" ? "md:min-h-[min(600px,100%)] sm:max-w-[1000px]" : "md:min-h-[min(440px,100%)] sm:max-w-[840px]",
        )}
      >
        <DialogTitle className="sr-only">{props.label}</DialogTitle>
        <DialogDescription className="sr-only">{props.label}</DialogDescription>
        <div className="flex min-w-0 flex-col rounded-2xl bg-panel-sheet px-5 py-6 shadow-[inset_0_1px_rgb(255_255_255/0.05)] md:min-h-0 md:flex-1 md:overflow-y-auto md:px-9">{props.left}</div>
        <aside className="relative flex shrink-0 flex-col gap-1 px-4 pt-[54px] pb-4 md:w-[292px] md:overflow-y-auto">
          <div className="absolute top-2 right-2 flex items-center gap-1">
            {props.corner}
            <IconButton icon="close" size="sm" label={t("common.close")} onClick={() => props.onOpenChange(false)} />
          </div>
          {props.right}
        </aside>
      </DialogContent>
    </Dialog>
  );
}

/** One thing known of a task or an issue: its name, and the control that shows and changes it. */
export function PropertyRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid min-h-9 grid-cols-[78px_minmax(0,1fr)] items-center gap-1 text-ui">
      <span className="text-panel-dim">{label}</span>
      {children}
    </div>
  );
}
