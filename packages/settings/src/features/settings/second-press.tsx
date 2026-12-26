/** Actions that cannot be undone ask in place: the first press changes the
 *  words, the second one acts. The button keeps its width, so the second press
 *  lands where the first one did. */
import { useState, type ReactNode } from "react";
import { PILL } from "@thock/ui/components/application/settings/page-kit";
import { cn } from "@thock/ui/shadcn/utils";

/** Two texts in one place, as large as the larger one. */
export function Swap({ on, off, second, className }: { on: boolean; off: ReactNode; second: ReactNode; className?: string }) {
  return (
    <span className={cn("grid items-center *:col-start-1 *:row-start-1", className)}>
      <span aria-hidden={on} className={cn(on && "invisible")}>{off}</span>
      <span aria-hidden={!on} className={cn(!on && "invisible")}>{second}</span>
    </span>
  );
}

export interface SecondPress {
  armed: boolean;
  press: {
    onClick: (event: React.MouseEvent<HTMLButtonElement>) => void;
    onBlur: () => void;
    onMouseLeave: () => void;
  };
}

export function useSecondPress(onConfirm: () => void): SecondPress {
  const [armed, setArmed] = useState(false);
  const disarm = () => setArmed(false);
  return {
    armed,
    press: {
      onClick: (event) => {
        // WebKit does not focus a pressed button; without focus it never blurs.
        event.currentTarget.focus();
        setArmed(!armed);
        if (armed) onConfirm();
      },
      onBlur: disarm,
      onMouseLeave: disarm,
    },
  };
}

export function SecondPressPill({ label, sure, name, second, disabled, className }: {
  label: string;
  sure: string;
  /** Spoken name while it is not armed, when `label` alone does not say of what. */
  name?: string;
  second: SecondPress;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <button type="button" disabled={disabled} aria-label={second.armed ? sure : name} className={cn(PILL, className)} {...second.press}>
      <Swap on={second.armed} off={label} second={sure} className="text-center" />
    </button>
  );
}
