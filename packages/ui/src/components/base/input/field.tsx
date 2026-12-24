import { useId, type ReactNode } from "react";
import { cn } from "../../../shadcn/utils";

export interface FieldProps {
  label?: ReactNode;
  /** Line under the field; the error text when `isInvalid`. */
  hint?: ReactNode;
  isRequired?: boolean;
  isInvalid?: boolean;
  className?: string;
}

/** What a labelled control needs on its own element. */
export interface FieldControl {
  id: string;
  required?: boolean;
  "aria-invalid"?: true;
  "aria-describedby"?: string;
}

/** Label, control and hint, tied together for screen readers. */
export function Field({ id: idProp, label, hint, isRequired, isInvalid, className, children }: FieldProps & {
  id?: string;
  children: (control: FieldControl) => ReactNode;
}) {
  const auto = useId();
  const id = idProp ?? auto;
  const hintId = `${id}-hint`;
  return (
    <div className={cn("flex w-full flex-col items-start gap-1.5", className)}>
      {label && (
        <label htmlFor={id} className="text-sm font-medium">
          {label}
          {isRequired && (
            <span aria-hidden className="ml-0.5 text-destructive">
              *
            </span>
          )}
        </label>
      )}
      {children({
        id,
        required: isRequired,
        "aria-invalid": isInvalid || undefined,
        "aria-describedby": hint ? hintId : undefined,
      })}
      {hint && (
        <span id={hintId} className={cn("text-xs", isInvalid ? "text-destructive" : "text-muted-foreground")}>
          {hint}
        </span>
      )}
    </div>
  );
}
