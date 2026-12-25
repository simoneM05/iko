import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import X from "lucide-react/dist/esm/icons/x";
import { Dialog, DialogClose, DialogContent, DialogTitle } from "@thock/ui/shadcn/dialog";
import { cx } from "@thock/ui/utils/cx";

export const ICON_BUTTON =
  "flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-full text-muted-foreground outline-none transition-colors duration-(--k-dur-fast) hover:bg-(--k-glass-hover) hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60";

/** The composer's larger panels: the same glass as its menus, in a dialog. */
export function GlassDialog({ title, detail, onClose, className, children }: {
  title: string;
  /** Beside the title, quieter. */
  detail?: ReactNode;
  onClose: () => void;
  className?: string;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        showCloseButton={false}
        aria-describedby={undefined}
        // An overlay that fades would switch the blur off until its end.
        overlayClassName="bg-black/20 data-[state=open]:animate-none"
        className={cx("k-glass flex max-h-[calc(100%-2rem)] flex-col gap-0 rounded-3xl! border-0 p-[18px] shadow-none sm:max-w-[680px]", className)}
      >
        <header className="flex h-8 shrink-0 items-center gap-2 text-[15px] leading-5">
          <DialogTitle className="min-w-0 truncate text-[15px] leading-5 font-semibold">{title}</DialogTitle>
          {detail && <span className="shrink-0 text-muted-foreground tabular-nums">{detail}</span>}
          <span className="min-w-2 flex-1" />
          <DialogClose aria-label={t("common.close")} className={cx(ICON_BUTTON, "-mr-1.5")}>
            <X className="size-4" aria-hidden />
          </DialogClose>
        </header>
        {children}
      </DialogContent>
    </Dialog>
  );
}

export const GLASS_FIELD =
  "rounded-xl bg-(--k-glass-selected) px-3 text-[13.5px] leading-5 text-foreground outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring/60";
export const GLASS_BUTTON =
  "inline-flex h-8 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-full px-3.5 text-[13px] leading-5 font-medium outline-none transition-colors duration-(--k-dur-fast) focus-visible:ring-2 focus-visible:ring-ring/60 disabled:cursor-not-allowed disabled:opacity-50";
export const GLASS_PRIMARY = "bg-foreground text-background hover:opacity-90";
export const GLASS_QUIET = "text-foreground hover:bg-(--k-glass-hover)";
