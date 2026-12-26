import { useState } from "react";
import { PILL } from "@thock/ui/components/application/settings/page-kit";
import { cn } from "@thock/ui/shadcn/utils";

/** A button that asks once more in place: the first click arms it, the second
 *  one acts. Leaving it disarms it. It is as wide as its longer text, so that
 *  arming it moves nothing under the pointer. */
export function ConfirmButton({
  label,
  sure,
  disabled,
  onConfirm,
}: {
  label: string;
  sure: string;
  disabled?: boolean;
  onConfirm: () => void;
}) {
  const [armed, setArmed] = useState(false);
  return (
    <button
      type="button"
      disabled={disabled}
      data-widest={sure.length > label.length ? sure : label}
      onBlur={() => setArmed(false)}
      onMouseLeave={() => setArmed(false)}
      onClick={() => {
        setArmed(!armed);
        if (armed) onConfirm();
      }}
      className={cn(
        PILL,
        "grid content-center justify-items-center gap-0 before:invisible before:block before:h-0 before:overflow-hidden before:content-[attr(data-widest)]",
        armed && "bg-destructive/15 text-destructive hover:bg-destructive/25",
      )}
    >
      {armed ? sure : label}
    </button>
  );
}
