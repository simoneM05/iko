import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

export interface Undoable {
  id: number;
  text: string;
  undo: () => void;
}

const STAYS = 6000;

/** What was just done, with the way back. It waits while the pointer or the
 *  focus is on it. */
export function UndoToast({ toast, onGone }: { toast: Undoable | null; onGone: () => void }) {
  const { t } = useTranslation();
  const [held, setHeld] = useState(false);
  useEffect(() => {
    if (!toast || held) return;
    const timer = setTimeout(onGone, STAYS);
    return () => clearTimeout(timer);
  }, [toast, held, onGone]);
  // Its button can go away while it has the focus, and then nothing says so.
  useEffect(() => setHeld(false), [toast]);

  return (
    // Always there: a screen reader announces what changes inside it.
    <div role="status" className="pointer-events-none absolute inset-x-0 bottom-[18px] z-10 flex justify-center px-3">
      {toast && (
        <div
          key={toast.id}
          onMouseEnter={() => setHeld(true)}
          onMouseLeave={() => setHeld(false)}
          onFocus={() => setHeld(true)}
          onBlur={() => setHeld(false)}
          className="k-enter pointer-events-auto flex h-11 items-center gap-3 rounded-[13px] border bg-popover pr-1.5 pl-4 text-ui text-popover-foreground shadow-lg"
        >
          <span>{toast.text}</span>
          <button
            type="button"
            onClick={() => {
              onGone();
              toast.undo();
            }}
            className="h-8 rounded-[9px] px-3 font-medium text-fg-1 outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-ring"
          >
            {t("views.tasks.undo")}
          </button>
        </div>
      )}
    </div>
  );
}
