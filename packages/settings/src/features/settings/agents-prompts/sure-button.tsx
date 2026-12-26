import { useState } from "react";
import { cn } from "@thock/ui/shadcn/utils";
import { PILL, PILL_QUIET } from "@thock/ui/components/application/settings/page-kit";

/** Deletes on the second press. Both words are always there, one on the other,
 *  so the button never changes width under the pointer. */
export function SureButton({ label, sure, title, disabled, className, onConfirm }: {
  label: string;
  sure: string;
  /** What the second press is going to do, when the label is not enough. */
  title?: string;
  disabled?: boolean;
  className?: string;
  onConfirm: () => void;
}) {
  const [armed, setArmed] = useState(false);
  return (
    <button
      type="button"
      title={title}
      aria-label={armed ? sure : label}
      disabled={disabled}
      onBlur={() => setArmed(false)}
      onMouseLeave={() => setArmed(false)}
      onClick={() => {
        setArmed(!armed);
        if (armed) onConfirm();
      }}
      className={cn(PILL, armed ? "bg-foreground/12" : PILL_QUIET, "font-normal", className)}
    >
      <span className="grid text-center">
        <span aria-hidden className={cn("col-start-1 row-start-1", armed && "invisible")}>{label}</span>
        <span aria-hidden className={cn("col-start-1 row-start-1", !armed && "invisible")}>{sure}</span>
      </span>
    </button>
  );
}
