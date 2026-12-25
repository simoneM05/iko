import { useState } from "react";
import { Button } from "@thock/ui/kit/primitives";

/** A button that asks once more in place: the first click arms it, the second
 *  one acts. Leaving it disarms it. */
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
    <Button
      variant={armed ? "danger" : "secondary"}
      disabled={disabled}
      onBlur={() => setArmed(false)}
      onMouseLeave={() => setArmed(false)}
      onClick={() => {
        setArmed(!armed);
        if (armed) onConfirm();
      }}
    >
      {armed ? sure : label}
    </Button>
  );
}
