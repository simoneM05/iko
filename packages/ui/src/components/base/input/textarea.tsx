import { forwardRef, type ComponentPropsWithoutRef } from "react";
import { Textarea } from "../../../shadcn/textarea";
import { cn } from "../../../shadcn/utils";
import { Field, type FieldProps } from "./field";

export interface TextAreaProps
  extends FieldProps,
    Omit<ComponentPropsWithoutRef<"textarea">, "onChange" | "value" | "className" | "disabled" | "required"> {
  value?: string;
  onChange?: (value: string) => void;
  isDisabled?: boolean;
  /** Code font, for configuration files and scripts. */
  mono?: boolean;
  inputClassName?: string;
}

/** The shadcn/ui textarea with label and hint. `rows` sets the height; long
 *  text scrolls inside, so a dialog never outgrows the window. */
export const TextArea = forwardRef<HTMLTextAreaElement, TextAreaProps>(function TextArea(
  { id, label, hint, isRequired, isInvalid, isDisabled, className, inputClassName, mono, rows = 6, onChange, ...props },
  ref,
) {
  return (
    <Field id={id} label={label} hint={hint} isRequired={isRequired} isInvalid={isInvalid} className={className}>
      {(control) => (
        <Textarea
          ref={ref}
          {...control}
          rows={rows}
          disabled={isDisabled}
          onChange={(e) => onChange?.(e.target.value)}
          aria-label={label ? undefined : props.placeholder}
          className={cn("field-sizing-fixed min-h-0 resize-y", mono && "font-mono text-xs md:text-xs", inputClassName)}
          {...props}
        />
      )}
    </Field>
  );
});
